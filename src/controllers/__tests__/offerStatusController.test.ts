import { setOfferStatus } from '../offerStatusController';

const mockUpdate = jest.fn();
jest.mock('../../models', () => ({
  Experience: { findOneAndUpdate: (...args: any[]) => mockUpdate('experience', ...args) },
  Service: { findOneAndUpdate: (...args: any[]) => mockUpdate('service', ...args) },
}));

const run = async (kind: 'experience' | 'service', body: any, user: any) => {
  let status = 0; let json: any;
  const res: any = { status: (s: number) => { status = s; return res; }, json: (b: any) => { json = b; return res; } };
  await setOfferStatus(kind)({ params: { id: 'abc' }, body, user }, res);
  return { status, json };
};

beforeEach(() => mockUpdate.mockReset());

it('lets a provider pause their own service', async () => {
  mockUpdate.mockResolvedValue({ _id: 'abc', status: 'UNAVAILABLE' });
  const r = await run('service', { status: 'unavailable' }, { id: 'p1', role: 'PROVIDER' });
  expect(r.status).toBe(200);
  expect(mockUpdate).toHaveBeenCalledWith('service', { _id: 'abc', providerId: 'p1' }, { $set: { status: 'UNAVAILABLE' } }, expect.anything());
});

it('refuses a status the offer type does not have', async () => {
  const r = await run('experience', { status: 'UNAVAILABLE' }, { id: 'p1', role: 'PROVIDER' });
  expect(r.status).toBe(400);
  expect(mockUpdate).not.toHaveBeenCalled();
});

it('answers 404 for an offer of another provider', async () => {
  mockUpdate.mockResolvedValue(null);
  expect((await run('experience', { status: 'PUBLISHED' }, { id: 'p2', role: 'PROVIDER' })).status).toBe(404);
});
