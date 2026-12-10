import { handleUserDevices } from '../../lib/notifications/handlers.js';

export default async function handler(req: any, res: any) {
  try {
    return await handleUserDevices(req, res);
  } catch (err: any) {
    console.error('[API /notifications/devices] Unhandled exception:', err?.name || 'Error');
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(500).json({
        success: false,
        stage: 'api_entrypoint',
        error: `Unexpected server error managing registered devices (${err?.name || 'Error'}).`,
      });
    }
  }
}
