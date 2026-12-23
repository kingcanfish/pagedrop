import { constantTimeEqual } from './auth';
import type { PageRow } from './pages';

/** Whether this request may read the page. Callers answer a "no" as if the page did not exist. */
export async function canView(
  request: Request,
  page: PageRow,
  isSignedIn: () => Promise<boolean>
): Promise<boolean> {
  if (page.visibility === 'public') return true;
  if (page.visibility === 'link' && page.share_key) {
    const key = new URL(request.url).searchParams.get('key');
    if (key && (await constantTimeEqual(key, page.share_key))) return true;
  }
  return isSignedIn();
}
