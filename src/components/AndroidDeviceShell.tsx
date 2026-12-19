import React from 'react';
import { StartupSplashOverlay } from './StartupSplashOverlay';

interface AppShellProps {
  children: React.ReactNode;
  isStartupReady?: boolean;
}

export const AndroidDeviceShell: React.FC<AppShellProps> = ({ children, isStartupReady }) => {
  return (
    <div 
      id="vocabclash-root-shell"
      className="h-full h-[100dvh] w-full bg-[#FAF8F5] text-[#111318] dark:bg-[#0A0D13] dark:text-[#F8FAFC] flex flex-col md:flex-row p-0 overflow-hidden fixed inset-0 select-none transition-colors duration-200"
    >
      <StartupSplashOverlay isReady={isStartupReady} />
      {/* Main Responsive App Container: Full-screen on Mobile, Ergonomic Wide Dashboard on Desktop/Laptop */}
      <div className="w-full h-full max-w-full lg:max-w-[1600px] flex-1 flex flex-col md:flex-row overflow-hidden relative bg-[#FAF8F5] dark:bg-[#0A0D13] shadow-none dark:shadow-2xl transition-colors duration-200">
        {children}
      </div>
    </div>
  );
};
