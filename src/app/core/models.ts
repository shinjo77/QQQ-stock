export type Action = 'SELL' | 'HOLD' | 'BUY' | 'N/A';

export type Row = {
  ticker: string;
  lastDate: string;
  stockRet: number | null;
  stockRetShort: number | null; // ← 추가
  qqqRet: number | null;
  relPerf: number | null;
  action: Action;
  prevPrice?: number | null;  // ← 추가
  currPrice?: number | null;  // ← 추가
}
