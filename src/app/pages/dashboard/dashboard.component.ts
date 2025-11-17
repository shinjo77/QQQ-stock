import { Component, ChangeDetectorRef } from '@angular/core';
import { FormBuilder, FormGroup } from '@angular/forms';
import { StockService } from '../../core/stock.service';
import { environment } from '../../../environments/environment';
import { finalize, debounceTime, distinctUntilChanged, map, concatMap, delay as rxDelay, toArray } from 'rxjs/operators';
import { from } from 'rxjs';
import { Row } from '../../core/models';

// 원시 데이터 형태(주 단위 날짜/종가 시퀀스)
type Raw = { dates: Date[]; closes: number[] };

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss']
})
export class DashboardComponent {
  /** ===== 화면 상태 ===== */
  form: FormGroup;
  rows: Row[] = [];
  inputTickers = 'AAPL,MSFT,NVDA,TSLA,TEAM,CPNG,FLKR,PLUG,CHAT';
  loading = false;
  loadingMsg = '';
  error = '';

  /** ===== 계산 파라미터 기본값 ===== */
  lookback = environment.LOOKBACK_WEEKS;           // 상대수익 산정용 기간(주)
  underLimit = environment.UNDERPERFORM_LIMIT;     // 언더퍼폼 임계값(%p)
  loopControlWeek = environment.CONTROLBACK_WEEKS; // 컨트롤백용 기간(주)

  /** ===== 내부 상태 ===== */
  private priceCache = new Map<string, Raw>();     // 티커별 주간 데이터 캐시
  private readonly BENCHMARK_TICKER = 'QQQ';       // 벤치마크 티커

  constructor(
    private fb: FormBuilder,
    private stock: StockService,
    private cdr: ChangeDetectorRef
  ) {
    // 폼(설정) 초기화
    this.form = this.fb.group({
      lookback: [4],     // 최근 4주 기준
      loopControlWeek: [this.lookback - this.loopControlWeek],     // 최근 lookback - loopControlWeek 주 기준
      underLimit: [-8],  // 벤치마크 대비 -8%p 이하면 SELL
      overLimit: [5],    // 벤치마크 대비 +5%p 이상이면 BUY
    });

    // 폼 값이 바뀌면 테이블 재계산
    this.form.valueChanges
      .pipe(
        debounceTime(120),
        map(v => [
          Number(v.lookback)   || 1,
          Number(v.loopControlWeek) || 1,
          Number(v.underLimit) || 0,
          Number(v.overLimit)  || 0
        ] as [number, number, number, number]),
        // lookback/under/over 세 값이 모두 같을 때만 무시
        distinctUntilChanged((prev, curr) =>
          prev[0] === curr[0] && prev[1] === curr[1] && prev[2] === curr[2] && prev[3] === curr[3]
        )
      )
      .subscribe(([lookbackWeeks, loopControlWeeks, underLimitPp, overLimitPp]) => {
        this.recomputeTable(lookbackWeeks, loopControlWeeks, underLimitPp, overLimitPp);
      });
  }

  /** 데이터 가져와서 캐시에 넣고, 캐시 기반으로 표 계산 */
  run() {
    this.error = '';
    this.loading = true;
    this.loadingMsg = '데이터 준비 중...';
    this.rows = [];
    this.cdr.detectChanges();

    // 1) 입력 티커 정규화
    const userTickers = this.inputTickers
      .split(',')
      .map(s => s.trim().toUpperCase())
      .filter(Boolean);

    // 2) 벤치마크(QQQ)를 포함해 유니크 목록 구성
    const tickersWithBenchmark = Array.from(new Set([...userTickers, this.BENCHMARK_TICKER]));

    // 3) 폼값을 숫자로 안전 변환
    const { lookback, loopControlWeek, underLimit, overLimit } = this.form.value;
    const lookbackWeeks = Number(lookback)   || 4;
    const loopControlWeeks = Number(lookbackWeeks - loopControlWeek) || 1;
    const underLimitPp  = Number(underLimit) || -8;
    const overLimitPp   = Number(overLimit)  || 5;

    // 4) 티커별로 순차 호출(429 회피용), 모두 받은 후 캐시 채우고 재계산
    from(tickersWithBenchmark).pipe(
      concatMap((ticker, idx) => {
        this.loadingMsg = `${ticker} 데이터를 받아오는 중입니다…`;
        this.cdr.detectChanges();
        return this.stock.fetchWeekly(ticker).pipe(rxDelay(idx * 700)); // 살짝 간격
      }),
      toArray(),
      finalize(() => {
        this.loading = false;
        this.loadingMsg = '';
        this.cdr.detectChanges();
      })
    ).subscribe({
      next: (rawSeriesList: Raw[]) => {
        // 캐시 채우기
        tickersWithBenchmark.forEach((ticker, i) => {
          this.priceCache.set(ticker, rawSeriesList[i]);
        });
        // 캐시만 가지고 표 재계산
        this.recomputeTable(lookbackWeeks, loopControlWeeks, underLimitPp, overLimitPp);
      },
      error: (e) => {
        this.error = e?.message || '에러 발생';
      }
    });
  }

  /** 캐시된 가격 시퀀스를 바탕으로 표 데이터(Row[]) 계산 */
  // private recomputeTable(lookbackWeeks: number, loopControlWeeks: number, underLimitPp: number, overLimitPp: number) {
  //   if (!this.priceCache.size) return;

  //   // 벤치마크(예: QQQ) 수익률 계산
  //   const benchmarkSeries = this.priceCache.get(this.BENCHMARK_TICKER);
  //   if (!benchmarkSeries) return;

  //   const benchmarkReturn = this.stock.calcWindowReturn(benchmarkSeries.closes, lookbackWeeks);

  //   // 벤치마크를 항상 첫 행으로 보여주고, 나머지는 알파벳 정렬
  //   const orderedTickers = Array.from(this.priceCache.keys())
  //     .sort((a, b) =>
  //       a === this.BENCHMARK_TICKER ? -1 : (b === this.BENCHMARK_TICKER ? 1 : a.localeCompare(b))
  //     );

  //   this.rows = orderedTickers.map(ticker => {
  //     const series = this.priceCache.get(ticker)!;

  //     // 윈도우(lookback) 구간의 시작/끝 인덱스
  //     const endIdx = series.closes.length - 1;               // 최근 주
  //     const startIdx = Math.max(0, endIdx - lookbackWeeks);  // lookback 주 전(부족하면 0)

  //     // 시작/끝 종가
  //     const startPriceRaw = series.closes[startIdx];
  //     const endPriceRaw = series.closes[endIdx];

  //     // 윈도우 수익률(해당 티커)
  //     const stockReturn = this.stock.calcWindowReturn(series.closes, lookbackWeeks);

  //     // 벤치마크 대비 상대성과 + 액션(BUY/HOLD/SELL) 결정
  //     const { relPerf, action } = this.stock.decide(
  //       stockReturn,
  //       benchmarkReturn,
  //       underLimitPp,
  //       overLimitPp
  //     );

  //     // 최신 데이터 날짜(YYYY-MM-DD)
  //     const lastDateIso =
  //       series.dates.length
  //         ? series.dates[series.dates.length - 1].toISOString().slice(0, 10)
  //         : '';

  //     // 숫자 안전 포맷(소수 둘째 자리 반올림)
  //     const startPrice = Number.isFinite(startPriceRaw) ? Number(startPriceRaw.toFixed(2)) : null;
  //     const endPrice   = Number.isFinite(endPriceRaw)   ? Number(endPriceRaw.toFixed(2))   : null;

  //     return {
  //       ticker,
  //       lastDate: lastDateIso,
  //       stockRet: stockReturn   != null ? Number(stockReturn.toFixed(2))   : null,
  //       qqqRet:   benchmarkReturn != null ? Number(benchmarkReturn.toFixed(2)) : null,
  //       relPerf,
  //       action,

  //       // ✅ 용어를 명확히: prevPrice = "윈도우 시작 가격", currPrice = "최근 가격"
  //       prevPrice: startPrice,   // lookback 구간의 시작 시점 종가
  //       currPrice: endPrice      // 가장 최근 주 종가
  //     } as Row;
  //   });
  // }

  private recomputeTable(
  lookbackWeeks: number,
  loopControlWeeks: number,
  underLimitPp: number,
  overLimitPp: number
) {
  if (!this.priceCache.size) return;

  const benchmarkSeries = this.priceCache.get(this.BENCHMARK_TICKER);
  if (!benchmarkSeries) return;

  // 벤치마크: 긴 구간/짧은 구간 수익률
  const benchmarkReturnLong  = this.stock.calcWindowReturn(benchmarkSeries.closes, lookbackWeeks);
  const benchmarkReturnShort = this.stock.calcWindowReturn(benchmarkSeries.closes, Math.max(1, loopControlWeeks));

  const orderedTickers = Array.from(this.priceCache.keys())
    .sort((a, b) =>
      a === this.BENCHMARK_TICKER ? -1 : (b === this.BENCHMARK_TICKER ? 1 : a.localeCompare(b))
    );

  this.rows = orderedTickers.map(ticker => {
    const series = this.priceCache.get(ticker)!;

    // 인덱스
    const endIdx   = series.closes.length - 1;
    const startIdx = Math.max(0, endIdx - lookbackWeeks);

    // 시작/끝 가격
    const startPriceRaw = series.closes[startIdx];
    const endPriceRaw   = series.closes[endIdx];

    // 긴 구간/짧은 구간 수익률(티커)
    const stockReturnLong  = this.stock.calcWindowReturn(series.closes, lookbackWeeks);
    const stockReturnShort = this.stock.calcWindowReturn(series.closes, Math.max(1, loopControlWeeks));

    // 상대성: 티커 - 벤치마크
    const relPerfLong  = (stockReturnLong  != null && benchmarkReturnLong  != null)
      ? Number((stockReturnLong  - benchmarkReturnLong ).toFixed(2))
      : null;

    const relPerfShort = (stockReturnShort != null && benchmarkReturnShort != null)
      ? Number((stockReturnShort - benchmarkReturnShort).toFixed(2))
      : null;

    // 최종 액션: 두 구간 판단이 일치할 때만 확정
    const finalAction = this.decideWithConfirm(relPerfLong, relPerfShort, underLimitPp, overLimitPp);

    // 마지막 날짜
    const lastDateIso =
      series.dates.length
        ? series.dates[series.dates.length - 1].toISOString().slice(0, 10)
        : '';

    // 출력용 반올림
    const startPrice = Number.isFinite(startPriceRaw) ? Number(startPriceRaw.toFixed(2)) : null;
    const endPrice   = Number.isFinite(endPriceRaw)   ? Number(endPriceRaw.toFixed(2))   : null;

    return {
      ticker,
      lastDate: lastDateIso,
      stockRet: stockReturnLong != null ? Number(stockReturnLong.toFixed(2)) : null,
      stockRetShort: stockReturnShort != null ? Number(stockReturnShort.toFixed(2)) : null,
      qqqRet:   benchmarkReturnLong  != null ? Number(benchmarkReturnLong.toFixed(2)) : null,
      relPerf:  relPerfLong, // 표에는 "긴 구간 상대성"을 계속 보여줌
      action:   finalAction,
      prevPrice: startPrice,
      currPrice: endPrice
    } as Row;
  });
}


  /** 액션 뱃지용 CSS 클래스 */
  badgeClass(action: Row['action']) {
    if (action === 'SELL') return 'badge badge-sell';
    if (action === 'BUY')  return 'badge badge-buy';
    if (action === 'HOLD') return 'badge badge-hold';
    return 'badge';
  }

  /** 상대성과 텍스트 색상 */
  relClass(relPerf: number | null) {
    if (relPerf == null) return '';
    const ul = Number(this.form.value.underLimit) || 0;
    return relPerf <= ul ? 'text-sell' : (relPerf >= 0 ? 'text-up' : 'text-down');
  }

    /** 기본 decide 결과와 짧은 구간(decide) 결과가 같을 때만 확정 */
  private decideWithConfirm(
    longRelPerf: number | null,
    shortRelPerf: number | null,
    underLimitPp: number,
    overLimitPp: number
  ): Row['action'] {
    const longAction  = this.pickAction(longRelPerf,  underLimitPp, overLimitPp);
    const shortAction = this.pickAction(shortRelPerf, underLimitPp, overLimitPp);

    // 둘 다 유효하고 동일하면 확정, 아니면 HOLD
    if (longAction && shortAction && longAction === shortAction) return longAction;
    return 'HOLD';
  }

  /** 상대성과 임계값으로 BUY/HOLD/SELL 1회 판단 */
  private pickAction(
    relPerf: number | null,
    underLimitPp: number,
    overLimitPp: number
  ): Row['action'] | null {
    if (relPerf == null) return null;
    if (relPerf >= overLimitPp) return 'BUY';
    if (relPerf <= underLimitPp) return 'SELL';
    return 'HOLD';
}

}
