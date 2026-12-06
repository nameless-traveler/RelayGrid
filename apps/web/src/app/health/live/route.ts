import { healthResponse } from '../../../health';

// Never cache a health answer at build time.
export const dynamic = 'force-dynamic';

export const GET = healthResponse;
