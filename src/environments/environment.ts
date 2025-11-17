// This file can be replaced during build by using the `fileReplacements` array.
// `ng build` replaces `environment.ts` with `environment.prod.ts`.
// The list of file replacements can be found in `angular.json`.

// export const environment = {
//   production: false,
//   YF_BASE_URL: 'https://yfapi.net/v8/finance/chart', // Yahoo Finance via RapidAPI (yfapi)
//   YF_API_KEY: 'YOUR_YFAPI_KEY',                      // ← 여기에 본인 키 넣기
//   DEFAULT_RANGE: '2y',       // 주봉 비교 기간
//   DEFAULT_INTERVAL: '1wk',   // 주봉
//   UNDERPERFORM_LIMIT: -10,   // QQQ 대비 -10%p 이하면 SELL
//   LOOKBACK_WEEKS: 52         // 최근 52주로 상대성과 계산
// };

export const environment = {
  production: false,
  // RapidAPI Yahoo Finance (apidojo)
  YF_BASE_URL: 'https://apidojo-yahoo-finance-v1.p.rapidapi.com', // ❗ base URL만
  YF_HOST: 'apidojo-yahoo-finance-v1.p.rapidapi.com',
  // YF_API_KEY: 'a42ihCODm7mshEShTcZJgdCkgLSnp1y0vnGjsnmjgTcwobx7gC', //
  YF_API_KEY: '92c116c724msh1e19e8e6c653acap17fe17jsn122de8e260a2',  // 2025-10-01 created
  DEFAULT_RANGE: '2mo',       // 주봉 비교 기간
  DEFAULT_INTERVAL: '1wk',   // 주봉
  LOOKBACK_WEEKS: 4,        // 최근 52주 수익률
  CONTROLBACK_WEEKS: 1,        // 최근 52주 수익률
  UNDERPERFORM_LIMIT: -10,    // QQQ 대비 -10%p면 SELL
  OUTPERFORM_LIMIT: 5       // %p 이상이면 BUY
 };
/*
 * For easier debugging in development mode, you can import the following file
 * to ignore zone related error stack frames such as `zone.run`, `zoneDelegate.invokeTask`.
 *
 * This import should be commented out in production mode because it will have a negative impact
 * on performance if an error is thrown.
 */
// import 'zone.js/plugins/zone-error';  // Included with Angular CLI.
