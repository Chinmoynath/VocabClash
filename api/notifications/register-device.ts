import { handleRegisterDevice } from '../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handleRegisterDevice(req, res);
}
