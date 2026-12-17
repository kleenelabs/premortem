import { getDemoSource } from '../../../lib/server/demo-chain';
import { handleSimulate } from '../../../lib/server/handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request): Promise<Response> {
  return handleSimulate(req, { env: process.env, getDemoSource });
}
