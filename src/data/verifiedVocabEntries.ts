/**
 * Verified high-yield dictionary entries used as a leaf data module (no circular imports)
 * by both questionBankEngine (for reversed antonym/synonym generation) and educational resolvers.
 * Never fabricates placeholder text; only verified English & Hindi definitions.
 */
export interface VerifiedVocabEntry {
  english: string;
  hindi: string;
  mnemonic?: string;
  example?: string;
  root?: string;
}

export const VERIFIED_VOCAB_ENTRIES: Record<string, VerifiedVocabEntry> = {
  ethical: {
    english: 'Morally right; following moral principles and standards of conduct.',
    hindi: 'नैतिक / सदाचारी / नीतिसंगत',
    mnemonic: 'Ethics = principles of right and wrong; ethical means following moral ethics.',
    example: 'An ethical officer refuses bribes even under intense pressure.',
    root: 'Greek "ethikos" (from ethos: character, custom, moral nature).',
  },
  nefarious: {
    english: 'Extremely wicked, villainous, or criminal.',
    hindi: 'दुष्ट / अधर्मी / कुटिल',
    mnemonic: 'Nefarious sounds like "Not Fair to Us" — wicked and criminal.',
    example: 'The investigation exposed a nefarious smuggling syndicate.',
    root: 'Latin "nefarius" (ne- "not" + fas "divine law").',
  },
  enrage: {
    english: 'To make someone extremely angry or furious.',
    hindi: 'भड़काना / क्रोधित करना / गुस्सा दिलाना',
    mnemonic: 'En + Rage = putting someone into a state of rage.',
    example: 'The unfair penalty threatened to enrage the peaceful protesters.',
    root: 'Old French "enrager" (en- "in" + rage "fury").',
  },
  placate: {
    english: 'To make someone less angry or hostile; to calm or soothe.',
    hindi: 'शांत करना / मनाना / संतुष्ट करना',
    mnemonic: 'Play + Cake: give someone a cake to calm them down and placate them.',
    example: 'The manager offered a sincere apology to placate the upset customer.',
    root: 'Latin "placare" (to appease, calm, soothe).',
  },
  pacify: {
    english: 'To quell anger, agitation, or excitement; to bring peace.',
    hindi: 'शांत करना / शमन करना / शांति स्थापित करना',
    mnemonic: 'Pacifier calms a crying baby — pacify means to calm anger or conflict.',
    example: 'Peacekeepers were deployed to pacify the tense border region.',
    root: 'Latin "pacificus" (pax "peace" + facere "to make").',
  },
  appease: {
    english: 'To pacify or placate someone by acceding to their demands.',
    hindi: 'शांत करना / तुष्ट करना / खुश करना',
    mnemonic: 'At Peace (Appease) — yielding to demands to keep someone at peace.',
    example: 'Concessions alone could not appease the aggressive rival faction.',
    root: 'Old French "apaisier" (a- "to" + pais "peace").',
  },
  mollify: {
    english: 'To soften or reduce the severity of anger, anxiety, or tension.',
    hindi: 'शांत करना / कोमल बनाना / नरम करना',
    mnemonic: 'Molly + Soft (Latin mollis) — softening someone\'s anger.',
    example: 'Her gentle tone helped mollify the strict examiner.',
    root: 'Latin "mollificare" (mollis "soft" + facere "to make").',
  },
  bulging: {
    english: 'Swelling outward or protruding beyond a normal surface.',
    hindi: 'उभरा हुआ / फूला हुआ',
    mnemonic: 'A bulge pops outward — bulging means swollen or sticking out.',
    example: 'His pockets were bulging with exam notes and flashcards.',
    root: 'Old French "bouge" (leather bag, swelling).',
  },
  contracting: {
    english: 'Decreasing in size, number, or range; shrinking inward.',
    hindi: 'सिकुड़ना / संकुचित होना',
    mnemonic: 'Contract = pull together (con- + tract) — shrinking inward.',
    example: 'Metal rails begin contracting rapidly when temperatures drop.',
    root: 'Latin "contrahere" (com- "together" + trahere "to draw").',
  },
  swelling: {
    english: 'Becoming larger or rounder in size, typically from expansion or fluid.',
    hindi: 'सूजन / फूलना / बढ़ना',
  },
  weeping: {
    english: 'Shedding tears out of grief, pain, or deep emotion.',
    hindi: 'रोना / विलाप करना',
  },
  hanging: {
    english: 'Suspended from above without support from below.',
    hindi: 'लटकना / टंगा हुआ',
  },
  cruel: {
    english: 'Willfully causing pain or suffering to others; merciless and unkind.',
    hindi: 'क्रूर / निर्दयी / बेरहम',
    mnemonic: 'Cruel = without care or mercy, inflicting pain.',
    example: 'The villagers protested against the cruel landlord.',
    root: 'Latin "crudelis" (rude, unfeeling, harsh).',
  },
  benevolent: {
    english: 'Well-meaning, kind, and showing goodwill toward others.',
    hindi: 'दयालु / परोपकारी / उदार',
    mnemonic: 'Bene (good) + Vol (wish) — wishing good for everyone.',
    example: 'The benevolent donor funded scholarships for rural students.',
    root: 'Latin "benevolens" (bene "well" + velle "to wish").',
  },
  mean: {
    english: 'Unwilling to give or share; petty, stingy, or unkind.',
    hindi: 'कंजूस / तुच्छ / नीच',
    mnemonic: 'A mean person is small-hearted and petty — the opposite of magnanimous.',
    example: 'It was mean of him to withhold credit from his teammates.',
    root: 'Old English "gemaene" (common, low, inferior).',
  },
  magnanimous: {
    english: 'Generous or forgiving, especially toward a rival or less powerful person.',
    hindi: 'उदार / महान हृदय वाला / क्षमाशील',
    mnemonic: 'Magna (great) + Animus (soul/mind) = great-hearted and generous.',
    example: 'In victory, the champion was magnanimous toward his defeated opponent.',
    root: 'Latin "magnanimus" (magnus "great" + animus "soul").',
  },
  unenthusiastic: {
    english: 'Not having or showing excitement, eagerness, or strong interest.',
    hindi: 'निरुत्साही / उदासीन / बिना जोश का',
    mnemonic: 'Un- (not) + Enthusiastic = lacking zeal or excitement.',
    example: 'The audience gave an unenthusiastic response to the dull speech.',
  },
  zealous: {
    english: 'Showing great energy, passion, or enthusiasm for a cause or objective.',
    hindi: 'उत्साही / जोशीला / समर्पित',
    mnemonic: 'Zeal = intense passion; zealous means full of fiery enthusiasm.',
    example: 'She was a zealous reformer committed to public education.',
    root: 'Greek "zelos" (ardor, fervent eagerness).',
  },
  panegyric: {
    english: 'A formal public speech or published text written in high praise of someone or something.',
    hindi: 'प्रशस्ति / गुणगान / प्रशंसा भाषण',
    mnemonic: 'Pan (all) + Agyris (assembly) — praising someone in front of the entire assembly.',
    example: 'The biographer delivered a glowing panegyric on the scientist\'s achievements.',
    root: 'Greek "panegyrikos" (pan "all" + agyris "assembly").',
  },
  harangue: {
    english: 'A lengthy, forceful, and aggressive or critical speech.',
    hindi: 'उग्र भाषण / कटु व्याख्यान / फटकार',
    mnemonic: 'Her + Angry speech = a loud, aggressive harangue.',
    example: 'The coach launched into a ten-minute harangue after the sloppy match.',
    root: 'Medieval Latin "harenga" (public speech to an assembly).',
  },
  tirade: {
    english: 'A long, angry speech of criticism, accusation, or denunciation.',
    hindi: 'कड़ी निंदा / लंबा क्रोधपूर्ण भाषण',
    example: 'He unleashed a bitter tirade against bureaucratic delays.',
    root: 'Italian "tirata" (a long speech or volley, from tirare "to draw/fire").',
  },
  lecture: {
    english: 'An educational talk to an audience, or a stern scolding speech.',
    hindi: 'व्याख्यान / उपदेश / डांट-फटकार',
    example: 'The principal gave the latecomers a stern lecture on punctuality.',
    root: 'Latin "lectura" (a reading, from legere "to read").',
  },
  diatribe: {
    english: 'A forceful and bitter verbal attack against someone or something.',
    hindi: 'कटु आलोचना / तीखा प्रहार',
    example: 'The editorial was a fierce diatribe against corruption.',
    root: 'Greek "diatribe" (discourse, wearing away of time).',
  },
  praise: {
    english: 'Expression of warm approval, admiration, or commendation.',
    hindi: 'प्रशंसा / तारीफ / सराहना',
  },
  tribute: {
    english: 'An act, statement, or gift intended to show gratitude, respect, or admiration.',
    hindi: 'श्रद्धांजलि / सम्मान / प्रशंसा',
  },
  provoke: {
    english: 'To deliberately stimulate anger, resentment, or a strong reaction.',
    hindi: 'उकसाना / भड़काना / उत्तेजित करना',
  },
  soothe: {
    english: 'To gently calm a person or relieve pain and distress.',
    hindi: 'शांत करना / आराम देना / सांत्वना देना',
  },
  aggravate: {
    english: 'To make a problem, injury, or offense worse or more serious; to annoy.',
    hindi: 'बिगाड़ना / और गंभीर करना / भड़काना',
  },
  virtuous: {
    english: 'Having or showing high moral standards and righteousness.',
    hindi: 'सदाचारी / गुणी / धार्मिक',
  },
  malevolent: {
    english: 'Having or showing a wish to do evil or harm to others.',
    hindi: 'दुर्भावनापूर्ण / द्वेषी / अहितकर',
  },
  apathetic: {
    english: 'Showing or feeling no interest, enthusiasm, or concern.',
    hindi: 'उदासीन / बेपरवाह / निरुत्साही',
  },
  indifferent: {
    english: 'Having no particular interest or sympathy; unconcerned.',
    hindi: 'उदासीन / तटस्थ / बेपरवाह',
  },
};
