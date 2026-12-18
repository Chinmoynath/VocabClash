import React from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { AuthCard } from './AuthCard';

interface GoogleAuthCardProps {
  currentUser: FirebaseUser | null;
  isSyncing: boolean;
  onUserChange?: (user: FirebaseUser | null) => void;
  onUpdatePlayer?: (updated: { name?: string }) => void;
  onManualSync?: () => void;
  onSignOut?: () => Promise<void>;
  onSuccessClose?: () => void;
  onRequireVerification?: (user: FirebaseUser, reason?: string) => void;
}

export const GoogleAuthCard: React.FC<GoogleAuthCardProps> = (props) => {
  return <AuthCard {...props} />;
};

export { AuthCard };
