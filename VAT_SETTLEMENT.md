# 부가세(VAT) 정산 정책 — 부가세 제외 후 8:2 배분

> 작성일: 2026-08-25
> 상태: **변경 예정** (현재 코드는 아직 부가세 포함 금액 기준 8:2)

## 1. 배경

현재 Grapplay는 **결제금액(부가세 포함) 전체를 기준으로 8:2**로 나누고 있다.

- 크리에이터: 결제금액 × 80%
- 플랫폼: 결제금액 × 20%

문제: 결제금액에는 부가세 10%가 포함되어 있고, 이 부가세는 플랫폼이 국세청에 신고·납부해야 하는 돈이다. 지금 방식대로면 부가세까지 크리에이터에게 배분되어, 플랫폼이 실제로 남는 돈에서 부가세를 떠안는 구조가 된다.

## 2. 변경할 정책

**부가세(10%)를 먼저 제외한 공급가액 기준으로 8:2 배분한다.**

```
결제금액 (부가세 포함, Gross)
  ├─ 부가세 = 결제금액 - 공급가액        → 플랫폼이 보관 후 국세청 납부
  └─ 공급가액 = 결제금액 ÷ 1.1
       ├─ 크리에이터 = floor(공급가액 × 0.8)
       └─ 플랫폼 수수료 = 공급가액 × 0.2
```

### 계산 예시 (₩11,000 결제)

| 항목 | 현재 (부가세 무시) | 변경 후 (부가세 제외) |
|---|---|---|
| 결제금액 | ₩11,000 | ₩11,000 |
| 부가세 (10%) | 구분 없음 | ₩1,000 |
| 공급가액 | — | ₩10,000 |
| 크리에이터 (80%) | ₩8,800 | **₩8,000** |
| 플랫폼 (20%) | ₩2,200 | **₩2,000** |

원 단위 절사(floor)는 크리에이터 몫에 적용하고, 나머지는 플랫폼 몫으로 처리하여 `결제금액 = 크리에이터 수익 + 플랫폼 몫(부가세 포함)` 이 항상 성립하게 한다.

```ts
const supplyAmount = amountValue / 1.1;              // 공급가액
const creatorRevenue = Math.floor(supplyAmount * 0.8); // 크리에이터 몫
const platformFee = amountValue - creatorRevenue;      // 플랫폼 몫 + 부가세
```

## 3. 수정해야 하는 코드 위치

### 3.1 Edge Functions (결제 시점에 revenue_ledger 기록)

| 파일 | 위치 | 현재 로직 |
|---|---|---|
| `supabase/functions/verify-portone-payment/index.ts` | 피드백 결제 블록 (~331행) | `platformFee = floor(amount * 0.2)` |
| `supabase/functions/verify-portone-payment/index.ts` | 코스/루틴/드릴/스파링/번들 블록 (~366행) | `platformFee = floor(amount * 0.2)` |
| `supabase/functions/verify-paypal-payment/index.ts` | 콘텐츠 결제 블록 (~216행) | `platformFee = floor(amount * 0.2 * 100) / 100` (USD) |

세 곳 모두 위의 공급가액 기준 공식으로 교체.
(PayPal은 해외 결제라 부가세 처리 방식이 다를 수 있으므로 세무사 확인 필요 — 아래 §5 참고)

참고: `portone-webhook`, `stripe-webhook` 은 구독 결제를 `platform_fee = 전액, creator_revenue = 0` 으로만 기록하고 실제 배분은 월별 배치 함수가 하므로 수정 불필요.

### 3.2 구독 수익 월별 배분 함수 (DB)

`calculate_monthly_subscription_distribution(target_month)` — 최신 정의는
`supabase/migrations/20260210_complimentary_period.sql` 에 있음.

```sql
-- 현재
distributable_amount := total_sub_revenue * 0.8;

-- 변경 후
distributable_amount := floor(total_sub_revenue / 1.1 * 0.8);
```

### 3.3 월별 정산 뷰 (DB)

`creator_monthly_settlements` — 최신 정의는 `update_settlement_view_v2.sql`.

```sql
-- 현재
FLOOR(SUM(cs.amount) * 0.8) as settlement_amount,
FLOOR(SUM(cs.amount) * 0.2) as platform_fee

-- 변경 후
FLOOR(SUM(cs.amount) / 1.1 * 0.8) as settlement_amount,
SUM(cs.amount) - FLOOR(SUM(cs.amount) / 1.1 * 0.8) as platform_fee  -- 부가세 포함
```

같은 뷰 안의 구독 수익 역산 라인도 함께 수정해야 함 (ledger에는 크리에이터 순수익이 기록되므로 Gross로 되돌리는 공식이 바뀜):

```sql
-- 현재: Gross = Net / 0.8
floor(rl.creator_revenue / 0.8) as amount

-- 변경 후: Gross = Net / 0.8 * 1.1
floor(rl.creator_revenue / 0.8 * 1.1) as amount
```

### 3.4 프론트엔드

`AdminPayoutsTab`, `CreatorDashboard` 등은 뷰/레저 값을 읽어서 표시만 하므로 **코드 수정 불필요**. 단, 크리에이터에게 배분율을 안내하는 문구가 있다면 "판매금액(부가세 제외)의 80%"로 표현을 맞출 것.

## 4. 적용 순서 (배포 체크리스트)

1. [ ] Edge Function 2개 수정 후 배포 (`verify-portone-payment`, `verify-paypal-payment`)
2. [ ] Supabase SQL Editor에서 `calculate_monthly_subscription_distribution` 함수 교체
3. [ ] `creator_monthly_settlements` 뷰 교체
4. [ ] 적용 시점 결정: **이미 기록된 revenue_ledger 과거 데이터를 소급 수정할지, 적용일 이후 결제부터만 새 공식을 쓸지** 결정 필요 (소급 시 기존 정산 내역과 불일치 발생)
5. [ ] 크리에이터 공지 (배분 기준 변경 안내)

## 5. 확인 필요 사항

- **PayPal(해외) 결제**: 해외 소비자 대상 디지털 용역은 부가세 영세율/면세 여부가 달라질 수 있음. 국내 결제(포트원)와 동일하게 ÷1.1을 적용할지 세무사 확인 권장.
- **간이과세/일반과세** 여부에 따라 실제 납부세액은 달라지지만, 크리에이터 배분 기준은 위 공식으로 통일.
- 크리에이터가 사업자(세금계산서 발행)인 경우 지급액 처리 방식(원천징수 3.3% 등)은 별도 정책.
