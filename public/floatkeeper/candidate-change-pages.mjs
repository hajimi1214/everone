export const CANDIDATE_CHANGE_PAGE_SIZE = 24;

export function paginateCandidateChanges(changes, requestedPage, pageSize = CANDIDATE_CHANGE_PAGE_SIZE) {
  if (!Array.isArray(changes)) throw new TypeError('candidate changes must be an array');
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 0) throw new RangeError('candidate change page must be a nonnegative integer');
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new RangeError('candidate change page size must be a positive integer');
  const pageCount = Math.ceil(changes.length / pageSize);
  const page = pageCount ? Math.min(requestedPage, pageCount - 1) : 0;
  const startIndex = pageCount ? page * pageSize : 0;
  const endIndex = Math.min(startIndex + pageSize, changes.length);
  return {items: changes.slice(startIndex, endIndex), page, pageCount, total: changes.length,
    start: pageCount ? startIndex + 1 : 0, end: endIndex};
}
