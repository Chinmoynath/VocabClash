import { handleAdminGetStatus } from '../../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handleAdminGetStatus(req, res);
}
