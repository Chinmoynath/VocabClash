import React, { useState } from 'react';
import { Target, Check, CheckCircle2, X } from 'lucide-react';
import { PlayerProfile } from '../types';
import { User as FirebaseUser } from 'firebase/auth';
import { soundManager } from '../utils/audio';
import { parseTargetExam } from './CadreRankCard';
import { TARGET_EXAM_GROUPS } from './ProfileModal';
import { resolvePlayerName } from '../utils/nameHelper';
import { useTheme } from '../contexts/ThemeContext';
import { safeGetLocalStorage } from '../utils/safeStorage';

interface EditProfileModalProps {
  player: PlayerProfile;
  currentUser: FirebaseUser | null;
  onClose: () => void;
  onUpdatePlayer: (updated: Partial<PlayerProfile>) => void | Promise<void>;
}

export const EditProfileModal: React.FC<EditProfileModalProps> = ({
  player,
  currentUser,
  onClose,
  onUpdatePlayer,
}) => {
  const { isDark } = useTheme();
  const resolvedInitialName = resolvePlayerName({
    cloudName: player.name,
    authDisplayName: currentUser?.displayName,
    email: currentUser?.email || player.email,
  });
  const [name, setName] = useState<string>(resolvedInitialName);
  const [avatar, setAvatar] = useState<string>(player.avatar);
  const [targetExam, setTargetExam] = useState<string>(
    player.targetExam ||
    safeGetLocalStorage('vocabclash_user_chosen_target_exam') ||
    'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)'
  );
  const [selectedPhotoURL, setSelectedPhotoURL] = useState<string | null | undefined>(
    player.photoURL !== undefined ? player.photoURL : (currentUser?.photoURL || null)
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);

  const avatars = ['👮‍♂️', '👨‍💼', '👩‍🎓', '👨‍🏫', '👩‍⚖️', '🧑‍💻', '👨‍✈️', '👩‍🔬'];

  const popularCadres = [
    { label: 'SSC CPO - Sub-Inspector', full: 'SSC CPO - Sub-Inspector (Delhi Police / CAPF)' },
    { label: 'CGL GST Inspector', full: 'SSC CGL - GST Inspector (Central Excise / 4600 GP)' },
    { label: 'CGL Income Tax', full: 'SSC CGL - Income Tax Inspector (CBDT / 4600 GP)' },
    { label: 'CGL ASO (CSS/MEA)', full: 'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)' },
    { label: 'SSC CHSL (10+2)', full: 'SSC CHSL - Postal Assistant / DEO / LDC (10+2)' },
    { label: 'RRB NTPC Station Master', full: 'RRB NTPC - Station Master / Traffic Assistant' },
    { label: 'Bank PO (SBI / IBPS)', full: 'Bank PO (SBI / IBPS Probationary Officer)' },
  ];

  const handleSave = async () => {
    soundManager.playTap();
    setIsSaving(true);
    try {
      if (typeof window !== 'undefined' && targetExam) {
        localStorage.setItem('vocabclash_user_chosen_target_exam', targetExam);
      }
      await onUpdatePlayer({
        name: name.trim() || player.name,
        avatar,
        targetExam,
        photoURL: selectedPhotoURL !== undefined ? selectedPhotoURL : null,
      });
      setSavedSuccess(true);
      setTimeout(() => {
        onClose();
      }, 250);
    } catch (err) {
      console.error('Failed to save profile changes:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const parsedCadre = parseTargetExam(targetExam);

  if (!isDark) {
    return (
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-profile-modal-title"
      >
        <div
          className="w-full max-w-md bg-[#FAF8F5] border border-[#E5E0D8] rounded-3xl shadow-2xl relative max-h-[92vh] flex flex-col overflow-hidden text-[#111318]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Sticky Sheet Header */}
          <header className="sticky top-0 z-10 bg-white border-b border-[#E5E0D8] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#F0FDFA] text-[#0F766E] border border-[#E5E0D8] flex items-center justify-center shrink-0">
                <Target className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="edit-profile-modal-title"
                  className="font-['Domine',serif] font-bold text-[17px] sm:text-[18px] text-[#111318] leading-snug truncate"
                >
                  Edit Profile &amp; Target Exam
                </h3>
                <p className="text-[11px] font-medium text-[#374151] truncate">
                  Set your target cadre post &amp; aspirant details
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-9 h-9 rounded-full bg-white hover:bg-[#FAF8F5] text-[#374151] hover:text-[#111318] flex items-center justify-center border border-[#E5E0D8] cursor-pointer transition-colors shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          {/* Scrollable Form Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 space-y-5 no-scrollbar">
            {/* Active Target Cadre Card */}
            <section className="bg-white border border-[#E5E0D8] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[#0F766E]">
                  <Target className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151]">
                    ACTIVE TARGET CADRE:
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-[#F0FDFA] text-[#0F766E] border border-[#E5E0D8] font-mono text-[11px] font-semibold tabular-nums shrink-0">
                  2026 TARGET
                </span>
              </div>

              <div className="flex items-start">
                <span className="inline-flex items-center px-3 py-1 rounded-lg bg-[#0F766E] text-white text-xs font-semibold tracking-wide">
                  {parsedCadre.tag}
                </span>
              </div>

              <p className="text-[15px] font-semibold text-[#111318] leading-snug">
                {parsedCadre.detail}
              </p>
            </section>

            {/* Select Target Post / Exam */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="day-target-post-select"
                  className="text-xs font-semibold text-[#111318]"
                >
                  Select Target Post / Exam:
                </label>
                <span className="text-[11px] font-semibold text-[#0F766E]">
                  All Govt Boards
                </span>
              </div>
              <select
                id="day-target-post-select"
                value={targetExam}
                onChange={(e) => setTargetExam(e.target.value)}
                className="w-full rounded-xl bg-white border border-[#E5E0D8] hover:border-[#D1C7B8] focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C] px-3 py-2.5 text-sm text-[#111318] font-medium focus:outline-none cursor-pointer transition-colors"
              >
                {TARGET_EXAM_GROUPS.map((groupObj, gIdx) => (
                  <optgroup
                    key={gIdx}
                    label={groupObj.group}
                    className="bg-white font-semibold text-[#111318]"
                  >
                    {groupObj.exams.map((ex) => (
                      <option
                        key={ex}
                        value={ex}
                        className="bg-white text-[#111318] font-normal"
                      >
                        {ex}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </section>

            {/* Popular Target Posts Chips */}
            <section className="space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#374151] block">
                POPULAR TARGET POSTS:
              </span>
              <div className="flex flex-wrap gap-2">
                {popularCadres.map((item) => {
                  const isSelected = targetExam === item.full;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setTargetExam(item.full);
                      }}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#F0FDFA] text-[#0F766E] border-[#0F766E]'
                          : 'bg-white text-[#374151] border-[#E5E0D8] hover:bg-[#F3EFE9] hover:text-[#111318]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Aspirant Name Input */}
            <section className="pt-4 border-t border-[#E5E0D8] space-y-2">
              <label
                htmlFor="day-aspirant-name"
                className="text-xs font-semibold text-[#111318] block"
              >
                Aspirant Name:
              </label>
              <input
                id="day-aspirant-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter Aspirant Name"
                maxLength={30}
                className="w-full rounded-xl bg-white border border-[#E5E0D8] hover:border-[#D1C7B8] focus:border-[#C2410C] focus:ring-1 focus:ring-[#C2410C] px-3.5 py-2.5 text-[15px] font-medium text-[#111318] placeholder:text-[#94A3B8] focus:outline-none transition-colors"
              />
              {currentUser?.displayName && currentUser.displayName !== name && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setName(currentUser.displayName || name);
                  }}
                  className="text-[11px] text-[#0051AF] hover:underline font-semibold cursor-pointer"
                >
                  Use Account Name: {currentUser.displayName}
                </button>
              )}
            </section>

            {/* Aspirant Avatar / Photo Selection */}
            <section className="pt-4 border-t border-[#E5E0D8] space-y-2.5">
              <span className="text-xs font-semibold text-[#111318] block">
                Aspirant Avatar / Photo:
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {currentUser?.photoURL && (
                  <button
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setSelectedPhotoURL(currentUser.photoURL || undefined);
                    }}
                    className={`h-11 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border cursor-pointer transition-colors ${
                      selectedPhotoURL === currentUser.photoURL
                        ? 'bg-[#FFF7ED] text-[#C2410C] border-[#C2410C]'
                        : 'bg-white text-[#374151] border-[#E5E0D8] hover:bg-[#F3EFE9] hover:text-[#111318]'
                    }`}
                  >
                    <img
                      src={currentUser.photoURL}
                      alt="google avatar"
                      className="w-5 h-5 rounded-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <span>Google Photo</span>
                  </button>
                )}
                {avatars.map((av) => {
                  const isSelected = !selectedPhotoURL && avatar === av;
                  return (
                    <button
                      key={av}
                      type="button"
                      onClick={() => {
                        soundManager.playTap();
                        setAvatar(av);
                        setSelectedPhotoURL(null);
                      }}
                      className={`w-11 h-11 rounded-xl text-lg flex items-center justify-center border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#FFF7ED] border-[#C2410C] shadow-xs'
                          : 'bg-white border-[#E5E0D8] hover:bg-[#F3EFE9]'
                      }`}
                    >
                      {av}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Save & Cancel Actions */}
            <section className="pt-4 border-t border-[#E5E0D8] flex flex-col gap-2.5 pb-1">
              <button
                type="button"
                disabled={isSaving || savedSuccess}
                onClick={handleSave}
                className={`w-full min-h-[46px] px-4 py-3 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-75 ${
                  savedSuccess
                    ? 'bg-[#0F766E] text-white'
                    : 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white'
                }`}
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>
                  {savedSuccess
                    ? 'SAVED!'
                    : isSaving
                    ? 'SAVING...'
                    : 'SAVE CHANGES & SYNC'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  onClose();
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#F3EFE9] text-[#111318] font-semibold text-sm border border-[#E5E0D8] cursor-pointer transition-colors text-center"
              >
                Cancel
              </button>
            </section>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0A0B0E]/92 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-profile-modal-title"
    >
      <div
        className="w-full max-w-md bg-[#111318] border border-[#272B36] rounded-2xl shadow-2xl relative max-h-[92vh] flex flex-col overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Sheet Header */}
        <header className="sticky top-0 z-10 bg-[#111318] px-4 sm:px-5 pt-4 sm:pt-5 pb-2 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#3A190A] border border-[#8A4423] text-[#FB923C] flex items-center justify-center shrink-0">
              <Target className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <h3
                id="edit-profile-modal-title"
                className="font-daybreak-serif font-semibold text-[18px] text-white leading-snug"
              >
                Edit Profile &amp; Target Exam
              </h3>
              <p className="text-xs text-[#9CA3AF]">
                Set your target cadre post &amp; aspirant details
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playTap();
              onClose();
            }}
            className="w-9 h-9 rounded-full bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white flex items-center justify-center border border-[#272B36] cursor-pointer transition-colors shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Scrollable Form Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 pt-2 pb-4 sm:pb-5 space-y-4 no-scrollbar">
          {/* Active Target Cadre Card */}
          <section className="bg-[#181B22] border border-[#8A4423] rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[#D1D5DB]">
                <Target className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  ACTIVE TARGET CADRE:
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-[#3A190A] border border-[#8A4423] text-[#FB923C] font-daybreak-mono text-[11px] font-semibold uppercase tabular-nums shrink-0">
                2026 TARGET
              </span>
            </div>

            <div className="flex items-start">
              <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#C2410C] text-white text-xs font-semibold">
                {parsedCadre.tag}
              </span>
            </div>

            <p className="text-base font-semibold text-white leading-snug text-pretty">
              {parsedCadre.detail}
            </p>
          </section>

          {/* Select Target Post / Exam */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="dark-target-post-select"
                className="text-xs font-semibold text-white"
              >
                Select Target Post / Exam:
              </label>
              <span className="font-daybreak-mono text-[11px] font-semibold text-[#FB923C]">
                All Govt Boards
              </span>
            </div>
            <select
              id="dark-target-post-select"
              value={targetExam}
              onChange={(e) => setTargetExam(e.target.value)}
              className="w-full rounded-xl bg-[#0A0B0E] border border-[#272B36] hover:border-[#3E4454] focus:border-[#FB923C] px-3 py-2.5 text-sm text-white font-medium focus:outline-none cursor-pointer transition-colors"
            >
              {TARGET_EXAM_GROUPS.map((groupObj, gIdx) => (
                <optgroup
                  key={gIdx}
                  label={groupObj.group}
                  className="bg-[#111318] font-semibold text-[#FB923C]"
                >
                  {groupObj.exams.map((ex) => (
                    <option
                      key={ex}
                      value={ex}
                      className="bg-[#111318] text-white font-normal"
                    >
                      {ex}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </section>

          {/* Popular Target Posts Pills */}
          <section className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF] block">
              POPULAR TARGET POSTS:
            </span>
            <div className="flex flex-wrap gap-2">
              {popularCadres.map((item) => {
                const isSelected = targetExam === item.full;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setTargetExam(item.full);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#3A190A] border-[#8A4423] text-[#FB923C]'
                        : 'bg-[#181B22] border-[#272B36] text-[#D1D5DB] hover:text-white hover:bg-[#222630]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Aspirant Name Input */}
          <section className="space-y-2">
            <label
              htmlFor="dark-aspirant-name"
              className="text-xs font-semibold text-white block"
            >
              Aspirant Name:
            </label>
            <input
              id="dark-aspirant-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter Aspirant Name"
              maxLength={30}
              className="w-full rounded-xl bg-[#0A0B0E] border border-[#272B36] hover:border-[#3E4454] focus:border-[#FB923C] px-3.5 py-2.5 text-base font-semibold text-white placeholder:text-[#9CA3AF] focus:outline-none transition-colors"
            />
            {currentUser?.displayName && currentUser.displayName !== name && (
              <button
                type="button"
                onClick={() => {
                  soundManager.playTap();
                  setName(currentUser.displayName || name);
                }}
                className="text-[11px] text-[#FB923C] hover:underline font-semibold cursor-pointer"
              >
                Use Account Name: {currentUser.displayName}
              </button>
            )}
          </section>

          {/* Aspirant Avatar / Photo Selection */}
          <section className="pt-4 border-t border-[#272B36] space-y-2.5">
            <span className="text-xs font-semibold text-white block">
              Aspirant Avatar / Photo:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {currentUser?.photoURL && (
                <button
                  type="button"
                  onClick={() => {
                    soundManager.playTap();
                    setSelectedPhotoURL(currentUser.photoURL || undefined);
                  }}
                  className={`h-11 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border cursor-pointer transition-colors ${
                    selectedPhotoURL === currentUser.photoURL
                      ? 'bg-[#3A190A] text-[#FB923C] border-[#8A4423]'
                      : 'bg-[#181B22] text-[#D1D5DB] border-[#272B36] hover:bg-[#222630] hover:text-white'
                  }`}
                >
                  <img
                    src={currentUser.photoURL}
                    alt="google avatar"
                    className="w-5 h-5 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                  <span>Google Photo</span>
                </button>
              )}
              {avatars.map((av) => {
                const isSelected = !selectedPhotoURL && avatar === av;
                return (
                  <button
                    key={av}
                    type="button"
                    onClick={() => {
                      soundManager.playTap();
                      setAvatar(av);
                      setSelectedPhotoURL(null);
                    }}
                    className={`w-11 h-11 rounded-xl text-lg flex items-center justify-center border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#3A190A] border-[#FB923C]'
                        : 'bg-[#181B22] border-[#272B36] hover:bg-[#222630]'
                    }`}
                  >
                    {av}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Save & Cancel Actions */}
          <section className="pt-1 flex flex-col gap-2.5">
            <button
              type="button"
              disabled={isSaving || savedSuccess}
              onClick={handleSave}
              className={`w-full min-h-[46px] px-4 py-3 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-75 ${
                savedSuccess
                  ? 'bg-[#0F766E] text-white'
                  : 'bg-[#C2410C] hover:bg-[#9A3412] active:scale-[0.99] text-white'
              }`}
            >
              {savedSuccess ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>
                {savedSuccess
                  ? 'Saved!'
                  : isSaving
                  ? 'Saving...'
                  : 'Save Profile & Target'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundManager.playTap();
                onClose();
              }}
              className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-[#181B22] hover:bg-[#222630] text-[#D1D5DB] hover:text-white font-semibold text-sm border border-[#272B36] cursor-pointer transition-colors text-center"
            >
              Cancel
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};
