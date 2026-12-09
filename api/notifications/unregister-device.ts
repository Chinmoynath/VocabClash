import { handleUnregisterDevice } from '../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handleUnregisterDevice(req, res);
}
