import { Component, ChangeDetectorRef } from '@angular/core';
import { FormBuilder, FormGroup } from '@angular/forms';
import { StockService } from '../../core/stock.service';
import { environment } from '../../../environments/environment';
import { finalize, debounceTime, distinctUntilChanged, map, concatMap, delay as rxDelay, toArray } from 'rxjs/operators';
import { from } from 'rxjs';// dashboard.component.ts
import { Row } from '../../core/models'; // ← 로컬 Row 타입 제거하고 이걸로 통일


// (RxJS 7 이상이면 'rxjs'에서도 가져올 수 있지만 operators가 안전)
type Raw = { dates: Date[]; closes: number[] };

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss']
})
export class DashboardComponent {
  form: FormGroup;
  rows: Row[] = [];
  inputTickers = 'AAPL,MSFT,NVDA,TSLA,TEAM,CPNG,FLKR,PLUG,CHAT';
  // inputTickers = 'PLUG';
  lookback = environment.LOOKBACK_WEEKS;
  underLimit = environment.UNDERPERFORM_LIMIT;

  loading = false;
  loadingMsg = '';   // ✅ 추가
  error = '';

  /** ✅ 원시 데이터 캐시 (한 번만 받아 두고 재계산에 사용) */
  private cache = new Map<string, Raw>();
  private qqq = 'QQQ';

  cdr: ChangeDetectorRef;

  constructor(private fb: FormBuilder, private stock: StockService, cdr: ChangeDetectorRef) {
    this.cdr = cdr;
    this.form = this.fb.group({
      lookback: [4],       // 주
      underLimit: [-8],    // %p
      overLimit: [5],       // %p
    });

      this.form.valueChanges
        .pipe(
          debounceTime(120),
          map(v => [Number(v.lookback)||1, Number(v.underLimit)||0, Number(v.overLimit)||0] as [number, number, number]),
          distinctUntilChanged((a, b) => a[0]===b[0] && a[1]===b[1] && a[2]===b[2])
        )
        .subscribe(([lb, ul, ol]) => this.recompute(lb, ul, ol));   // ← overLimit까지 전달

  }
run() {
  this.error = '';
  this.loading = true;
  this.loadingMsg = '데이터 준비 중...';
  this.rows = [];
  this.cdr.detectChanges();

  const list = this.inputTickers.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const { lookback, underLimit, overLimit } = this.form.value;
  const lb = Number(lookback)   || 4;
  const ul = Number(underLimit) || -8;
  const ov = Number(overLimit)  || 5;

  // sequential로 ticker별 호출
  from([...list, this.qqq]).pipe(
    concatMap((t, i) => {
      this.loadingMsg = `${t} 데이터를 받아오는 중입니다…`; // ✅ ticker별 메시지 갱신
      this.cdr.detectChanges();
      return this.stock.fetchWeekly(t).pipe(rxDelay(i*800));
    }),
    toArray(),
    finalize(() => {
      this.loading = false;
      this.loadingMsg = '';
      this.cdr.detectChanges();
    })
  ).subscribe({
    next: raws => {
      [...list, this.qqq].forEach((t,i)=>this.cache.set(t, raws[i]));
      this.recompute(lb, ul, ov);
    },
    error: e => { this.error = e?.message || '에러 발생'; }
  });

  // ✅ QQQ 포함한 유니크 목록
  const listWithQQQ = Array.from(new Set([...list, this.qqq]));

  // ✅ 티커당 1번씩만 호출(429 회피용 순차 + 지연), 모두 받은 뒤 캐시로만 계산
  from(listWithQQQ).pipe(
    concatMap((t, i) => this.stock.fetchWeekly(t).pipe(rxDelay(i * 600))),
    toArray(),
    finalize(() => this.loading = false)
  ).subscribe({
    next: (raws: Raw[]) => {
      // 캐시 채우기
      listWithQQQ.forEach((t, i) => this.cache.set(t, raws[i]));
      // 캐시만으로 테이블 계산
      this.recompute(lb, ul, ov);
    },
    error: (e) => { this.error = e?.message || '에러 발생'; }
  });
}

private recompute(lookback: number, underLimit: number, overLimit: number) {
  if (!this.cache.size) return;
  const q = this.cache.get(this.qqq);
  if (!q) return;

  const qqqRet = this.stock.calcWindowReturn(q.closes, lookback);

  const tickers = Array.from(this.cache.keys())
    .sort((a,b) => a === this.qqq ? -1 : (b === this.qqq ? 1 : a.localeCompare(b)));

  this.rows = tickers.map(t => {
    const d = this.cache.get(t)!;
    const end = d.closes.length - 1;
    const start = Math.max(0, end - lookback);

    const p0 = d.closes[start];
    const pt = d.closes[end];

    const stockRet = this.stock.calcWindowReturn(d.closes, lookback);
    const { relPerf, action } = this.stock.decide(stockRet, qqqRet, underLimit, overLimit);

    const last = d.dates.length ? d.dates[d.dates.length - 1].toISOString().slice(0,10) : '';

    return {
      ticker: t,
      lastDate: last,
      stockRet: stockRet != null ? Number(stockRet.toFixed(2)) : null,
      qqqRet:   qqqRet   != null ? Number(qqqRet.toFixed(2))   : null,
      relPerf,
      action,
      prevPrice: Number.isFinite(p0) ? Number(p0.toFixed(2)) : null, // ← 전가격
      currPrice: Number.isFinite(pt) ? Number(pt.toFixed(2)) : null  // ← 현가격
    } as Row;
  });
}

badgeClass(action: Row['action']) {
  if (action === 'SELL') return 'badge badge-sell';
  if (action === 'BUY')  return 'badge badge-buy';
  if (action === 'HOLD') return 'badge badge-hold';
  return 'badge';
}

  relClass(v: number | null) {
    if (v == null) return '';
    const ul = Number(this.form.value.underLimit) || 0;  // ✅ 폼 값 사용
    return v <= ul ? 'text-sell' : (v >= 0 ? 'text-up' : 'text-down');
  }

}
