import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, forkJoin, from } from 'rxjs';
import { map, concatMap, delay, toArray } from 'rxjs/operators';
import { Row } from './models';

import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class StockService {
  private base = environment.YF_BASE_URL;

  private headers = new HttpHeaders({
    'x-rapidapi-key': environment.YF_API_KEY,
    'x-rapidapi-host': environment.YF_HOST
  });

  constructor(private http: HttpClient) {}

  private toUnix(d: Date) { return Math.floor(d.getTime() / 1000); }

  /** RapidAPI: stock/v2/get-chart (주봉) */
fetchWeekly(symbol: string): Observable<{ dates: Date[]; closes: number[] }> {
  const params = new HttpParams()
    .set('symbol', symbol)
    .set('interval', environment.DEFAULT_INTERVAL)  // '1wk'
    .set('range', '6mo')                            // 주간 변화율 보기엔 6개월 추천
    .set('region', 'US');

  return this.http
    .get<any>(`${this.base}/stock/v2/get-chart`, { headers: this.headers, params })
    .pipe(
      map((res: any) => {
        const r = res?.chart?.result?.[0];
        if (!r?.timestamp || !r?.indicators?.quote?.[0]?.close) {
          throw new Error('No data from API');
        }

        // 원시 배열
        const rawDates: Date[] = (r.timestamp as number[]).map((t: number) => new Date(t * 1000));
        const rawCloses: Array<number | null> = r.indicators.quote[0].close as Array<number | null>;

        // (1) 날짜/종가 페어로 묶기 + 타입 명시
        const pairs: Array<{ d: Date; c: number | null }> = rawDates.map(
          (d: Date, i: number) => ({ d, c: rawCloses[i] ?? null })
        );

        // (2) null/NaN/비정상 값 제거
        const cleaned: Array<{ d: Date; c: number }> = pairs
          .filter((row: { d: Date; c: number | null }) => row.c != null && Number.isFinite(row.c as number))
          .map((row: { d: Date; c: number | null }) => ({ d: row.d, c: Number(row.c) }));

        // (3) 아직 안 끝난 주(현재 주) 제거: 마지막 캔들이 최근 5일 이내면 pop
        const msDay = 24 * 60 * 60 * 1000;
        if (cleaned.length >= 1) {
          const last: { d: Date; c: number } = cleaned[cleaned.length - 1];
          const isCurrentWeekLike = (Date.now() - last.d.getTime()) < (5 * msDay);
          if (isCurrentWeekLike) cleaned.pop();
        }

        // 끝난 주가 최소 2개는 있어야 주간 변화율 계산 가능
        if (cleaned.length < 2) {
          // 데이터는 넘기되, 상위에서 N/A 처리하도록 빈에 가깝게 반환
          return { dates: cleaned.map((x: { d: Date; c: number }) => x.d),
                   closes: cleaned.map((x: { d: Date; c: number }) => x.c) };
        }

        return {
          dates: cleaned.map((x: { d: Date; c: number }) => x.d),
          closes: cleaned.map((x: { d: Date; c: number }) => x.c)
        };
      })
    );
}


  /** 이번주 vs 지난주 변화율 (%) */
  calcWeeklyChange(closes: number[]): number | null {
    if (!closes || closes.length < 2) return null;
    const pt = closes[closes.length - 1];
    const p1 = closes[closes.length - 2];
    if (!isFinite(pt) || !isFinite(p1) || p1 <= 0) return null;
    return (pt / p1 - 1) * 100;
  }

public calcWindowReturn(closes: number[], lookback: number): number | null {
  if (!closes || closes.length < 2) return null;
  const end = closes.length - 1;
  const start = Math.max(0, end - lookback);
  const p0 = closes[start], pt = closes[end];
  if (!Number.isFinite(p0) || !Number.isFinite(pt) || p0 <= 0) return null;
  return (pt / p0 - 1) * 100;
}

public decide(
  stockRet: number | null, qqqRet: number | null,
  underLimit: number, upperLimit: number
): { relPerf: number | null; action: 'SELL'|'HOLD'|'BUY'|'N/A' } {
  if (stockRet == null || qqqRet == null) return { relPerf: null, action: 'N/A' };
  const rel = Number((stockRet - qqqRet).toFixed(2));
  if (rel <= underLimit) return { relPerf: rel, action: 'SELL' };
  if (rel >= upperLimit) return { relPerf: rel, action: 'BUY' };
  return { relPerf: rel, action: 'HOLD' };
}

  makeDecisionWeekly(
    stockRetPct: number | null,
    qqqRetPct: number | null,
    underLimit = environment.UNDERPERFORM_LIMIT
  ): { relPerf: number | null; action: 'SELL' | 'HOLD' | 'BUY' | 'N/A' } {
    if (stockRetPct == null || qqqRetPct == null) return { relPerf: null, action: 'N/A' };
    const rel = Number((stockRetPct - qqqRetPct).toFixed(2));
    const action: 'SELL' | 'HOLD' | 'BUY' = rel <= underLimit ? 'SELL' : 'HOLD';
    return { relPerf: rel, action };
  }

  /** ✅ QQQ 기준 주간 변화율 비교 (429 회피용 sequential 호출) */
 fetchCompareSequential(
  tickers: string[],
  qqq = 'QQQ',
  lookbackWeeks = 4,        // ← 화면 값 전달받음
  underLimit = -2,          // ← 화면 값 전달받음
  overLimit = 5,          // ← 화면 값 전달받음
  gapMs = 1200
): Observable<Row[]> {
  const unique = Array.from(new Set([...tickers.filter(t => t !== qqq), qqq]));

  return this.fetchWeekly(qqq).pipe(
    map(d => this.calcWindowReturn(d.closes, lookbackWeeks)), // ✅ 4주 수익률
    concatMap((qqqRet) =>
      from(unique).pipe(
        concatMap((symbol, idx) =>
          this.fetchWeekly(symbol).pipe(
            delay(idx * gapMs),
            map(d => {
              const stockRet = this.calcWindowReturn(d.closes, lookbackWeeks); // ✅ 4주
              const { relPerf, action } = this.makeDecisionWeekly(stockRet, qqqRet, underLimit); // ✅ 임계값 적용
              const lastDate = d.dates.length ? d.dates[d.dates.length - 1].toISOString().slice(0,10) : '';
              return {
                ticker: symbol,
                lastDate,
                stockRet: stockRet != null ? Number(stockRet.toFixed(2)) : null,
                qqqRet: qqqRet != null ? Number(qqqRet.toFixed(2)) : null,
                relPerf,
                action
              } as Row;
            })
          )
        ),
        toArray(),
        map(rows => rows.sort((a,b) => a.ticker === qqq ? -1 : (b.ticker === qqq ? 1 : a.ticker.localeCompare(b.ticker))))
      )
    )
  );
}

}
