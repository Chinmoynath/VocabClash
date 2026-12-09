import { handleRecordOpenEvent } from '../../../lib/notifications/handlers';

export default async function handler(req: any, res: any) {
  return handleRecordOpenEvent(req, res);
}
