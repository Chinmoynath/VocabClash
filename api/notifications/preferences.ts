import { handlePreferences } from '../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handlePreferences(req, res);
}
