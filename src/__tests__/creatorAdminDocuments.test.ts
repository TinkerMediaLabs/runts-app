import { planDocumentSave, planDocumentUpload, cleanFileName, docPrefix } from '../../amplify/functions/creator-admin/core';

const NOW = '2026-12-22T17:00:00.000Z';
describe('planDocumentUpload', () => {
  test('keys never contain the file name', () => {
    const p = planDocumentUpload({ payeeId: 'pay_1', kind: 'license', fileName: 'C:\\x\\Runts License - Ann <1>.pdf' }, NOW, 'abcdef0123456789');
    expect(p).toEqual({ ok: true, payeeId: 'pay_1', kind: 'license', fileName: 'Runts License - Ann 1.pdf', key: 'creator-agreements/pay_1/20261222-abcdef0123456789.pdf' });
  });
  test('rejects bad payee, kind, non-PDF and bad id', () => {
    expect(planDocumentUpload({ payeeId: '../x', kind: 'license', fileName: 'a.pdf' }, NOW, 'abcdef01').ok).toBe(false);
    expect(planDocumentUpload({ payeeId: 'p', kind: 'tax', fileName: 'a.pdf' }, NOW, 'abcdef01').ok).toBe(false);
    expect(planDocumentUpload({ payeeId: 'p', kind: 'license', fileName: 'w9.docx' }, NOW, 'abcdef01').ok).toBe(false);
    expect(planDocumentUpload({ payeeId: 'p', kind: 'license', fileName: 'a.pdf' }, NOW, '../..').ok).toBe(false);
  });
});

describe('planDocumentSave', () => {
  const key = 'creator-agreements/pay_1/20261222-abcdef0123456789.pdf';
  test('accepts the payee\'s own key and a real date', () => {
    expect(planDocumentSave({ payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key, signedAt: '2026-12-01', note: ' ok ' }))
      .toEqual({ ok: true, payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key, signedAt: '2026-12-01', note: 'ok' });
  });
  test('blank date means none', () => {
    const p: any = planDocumentSave({ payeeId: 'pay_1', kind: 'other', fileName: 'a.pdf', key, signedAt: '' });
    expect(p.ok).toBe(true); expect(p.signedAt).toBeNull(); expect(p.note).toBeNull();
  });
  test('refuses another payee\'s key, a wrong shape, and a bad date', () => {
    expect(planDocumentSave({ payeeId: 'pay_2', kind: 'license', fileName: 'a.pdf', key }).ok).toBe(false);
    expect(planDocumentSave({ payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key: 'submissions/pay_1/x.pdf' }).ok).toBe(false);
    expect(planDocumentSave({ payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key: `${docPrefix('pay_1')}../x.pdf` }).ok).toBe(false);
    expect(planDocumentSave({ payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key, signedAt: '12/01/2026' }).ok).toBe(false);
    expect(planDocumentSave({ payeeId: 'pay_1', kind: 'license', fileName: 'a.pdf', key, signedAt: '2026-13-45' }).ok).toBe(false);
  });
  test('file name cleaner', () => {
    expect(cleanFileName('a.PDF')).toBe('a.PDF'); expect(cleanFileName('a.txt')).toBeNull(); expect(cleanFileName(5)).toBeNull();
    expect(cleanFileName('x'.repeat(200) + '.pdf')).toBeNull();   // cut to 120 characters, which removes the extension
  });
});
