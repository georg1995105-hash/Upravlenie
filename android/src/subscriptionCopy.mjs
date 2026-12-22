// No prefetch, no URL in React state, storage or logs.
let latest = 0;
export const nextCopy = () => ++latest;
export async function copyChosen(id, ticket, active, read, write) {
  const key = String(id);
  if (!/^[1-9][0-9]{0,14}$/.test(key)) throw new Error('unavailable');
  const reply = await read('subscriptionLink&id=' + key, 'GET', null);
  if (ticket !== latest || !active()) return false;
  if (typeof reply?.url !== 'string' || !reply.url.startsWith('https://') || reply.url.length > 4096)
    throw new Error('unavailable');
  write(reply.url);
  return true;
}
