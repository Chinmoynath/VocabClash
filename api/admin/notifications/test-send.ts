import { handleAdminTestSend } from '../../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handleAdminTestSend(req, res);
}
