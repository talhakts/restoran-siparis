import { describe, expect, it } from 'vitest';
import {
  buildCancelTicket,
  buildInfoReceipt,
  buildKitchenTicket,
  buildTestTicket,
  decodeCp857,
  encodeCp857,
  formatKurusTL,
} from './escpos.js';

describe('ESC/POS CP857 Turkish encoding and ticket builders', () => {
  it('round-trips all Turkish characters in CP857 and replaces ₺ with TL', () => {
    const sample = 'çÇ ğĞ ıİ öÖ şŞ üÜ - 125,50 ₺';
    const encoded = encodeCp857(sample);
    const decoded = decodeCp857(encoded);

    expect(decoded).toBe('çÇ ğĞ ıİ öÖ şŞ üÜ - 125,50 TL');
  });

  it('formats integer kurus values into Turkish lira strings without float math', () => {
    expect(formatKurusTL(0)).toBe('0,00 TL');
    expect(formatKurusTL(3000)).toBe('30,00 TL');
    expect(formatKurusTL(16550)).toBe('165,50 TL');
    expect(formatKurusTL(5)).toBe('0,05 TL');
  });

  it('builds readable kitchen, cancel, test, and non-fiscal info receipts', () => {
    const kitchenBuf = buildKitchenTicket({
      printerName: 'Mutfak Yazıcı',
      orderNo: 14,
      channelName: 'Masa',
      tableName: 'S1',
      waiterName: 'Garson',
      createdAtMs: Date.now(),
      items: [
        { name: 'Kaşarlı Tost', quantity: 2, note: 'Ketçapsız olsun' },
        { name: 'Çay', quantity: 1, note: null },
      ],
    });
    const kitchenText = decodeCp857(kitchenBuf);
    expect(kitchenText).toContain('ADİSYON #14');
    expect(kitchenText).toContain('Masa - S1');
    expect(kitchenText).toContain('2x Kaşarlı Tost');
    expect(kitchenText).toContain('Not: Ketçapsız olsun');

    const cancelBuf = buildCancelTicket({
      printerName: 'Bar Yazıcı',
      orderNo: 14,
      channelName: 'Masa',
      tableName: 'S1',
      actorName: 'Garson',
      productName: 'Türk Kahvesi',
      quantity: 1,
      reason: 'Müşteri vazgeçti',
      cancelledAtMs: Date.now(),
    });
    const cancelText = decodeCp857(cancelBuf);
    expect(cancelText).toContain('*** İPTAL ***');
    expect(cancelText).toContain('1x Türk Kahvesi');
    expect(cancelText).toContain('Sebep: Müşteri vazgeçti');

    const receiptBuf = buildInfoReceipt({
      businessName: 'Örnek Kafe',
      orderNo: 14,
      channelName: 'Masa',
      tableName: 'S1',
      printedAtMs: Date.now(),
      items: [{ name: 'Kaşarlı Tost', quantity: 2, unitPriceKurus: 13000 }],
      subtotalKurus: 26000,
      discountKurus: 1000,
      totalKurus: 25000,
      netPaidKurus: 10000,
      remainingKurus: 15000,
    });
    const receiptText = decodeCp857(receiptBuf);
    expect(receiptText).toContain('BİLGİ FİŞİ');
    expect(receiptText).toContain('MALİ DEĞERİ YOKTUR');
    expect(receiptText).toContain('250,00 TL');
    expect(receiptText).toContain('150,00 TL');

    const testBuf = buildTestTicket('Bar Yazıcı');
    const testText = decodeCp857(testBuf);
    expect(testText).toContain('çÇ ğĞ ıİ öÖ şŞ üÜ');
  });
});
