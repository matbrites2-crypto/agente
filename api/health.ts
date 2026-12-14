export default function handler(
  _req: unknown,
  res: { status: (code: number) => { json: (payload: unknown) => unknown } }
) {
  return res.status(200).json({ status: 'ok', service: 'nexo-finance-ai' });
}
