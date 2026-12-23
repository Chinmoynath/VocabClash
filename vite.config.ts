import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { geminiApiPlugin } from './server/geminiPlugin';

const WATCH_IGNORED = [
  '**/dist/**',
  '**/build/**',
  '**/.git/**',
  '**/android/**',
  '**/.backup-admob-checkpoint/**',
  '**/.rollback/**',
];

function collectReferencedAiStudioAssets(rootDir: string): Set<string> {
  const referenced = new Set<string>();
  const pattern = /assets\/aistudio\/([A-Za-z0-9._-]+)/g;

  const scanFile = (filePath: string) => {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(content)) !== null) {
        if (match[1]) referenced.add(match[1]);
      }
    } catch {}
  };

  const scanDir = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'aistudio') continue;
        scanDir(fullPath);
      } else if (/\.(ts|tsx|js|jsx|mjs|cjs|css|html|json|xml)$/i.test(entry.name)) {
        scanFile(fullPath);
      }
    }
  };

  scanDir(path.join(rootDir, 'src'));
  scanFile(path.join(rootDir, 'index.html'));
  scanFile(path.join(rootDir, 'public', 'manifest.json'));
  scanFile(path.join(rootDir, 'public', 'sw.js'));
  return referenced;
}

function pruneUnusedAiStudioAssetsPlugin(): Plugin {
  return {
    name: 'prune-unused-aistudio-assets',
    apply: 'build',
    closeBundle() {
      const rootDir = __dirname;
      const distAiStudioDir = path.join(rootDir, 'dist', 'assets', 'aistudio');
      if (!fs.existsSync(distAiStudioDir)) return;

      const referenced = collectReferencedAiStudioAssets(rootDir);
      if (referenced.size === 0) return;

      for (const entry of fs.readdirSync(distAiStudioDir, { withFileTypes: true })) {
        if (!referenced.has(entry.name)) {
          fs.rmSync(path.join(distAiStudioDir, entry.name), { recursive: true, force: true });
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), geminiApiPlugin(), pruneUnusedAiStudioAssetsPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'vendor-firebase';
            if (id.includes('/pdfjs-dist/')) return 'vendor-pdf';
            if (id.includes('/lucide-react/')) return 'vendor-icons';
            if (id.includes('/motion/') || id.includes('/framer-motion/')) return 'vendor-motion';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio
      hmr: false,
      allowedHosts: true as const,
      watch: process.env.DISABLE_HMR === 'true' ? null : { ignored: WATCH_IGNORED },
    },
  };
});
