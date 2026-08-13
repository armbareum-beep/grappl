# 그래플레이 레퍼럴 시스템

두 가지 마케팅 프로그램을 하나의 코드/어트리뷰션 엔진 위에서 운영합니다.

| | **인플루언서 커미션** | **친구 추천** |
|---|---|---|
| 대상 | 선정된 인플루언서·파트너 (관리자 발급) | 전 회원 (가입 시 자동 발급) |
| 코드 | `program = 'influencer'` | `program = 'friend'` |
| 보상 | 결제 금액의 **30%** 커미션 (비율 조정 가능) | 추천인 **1개월** + 피추천인 **1개월** 무료 |
| 적용 결제 | 모든 결제 (구독·강좌·드릴·번들 등) | **구독 결제만** |
| 지급 시점 | 결제 즉시 `pending` 적립 → 관리자 승인 후 지급 | 결제 즉시 자동 지급 |
| 반복 | `commission_scope`로 첫 결제만 / 갱신 포함 선택 | 피추천인 1인당 1회 |

---

## 1. 사용자 흐름

### 인플루언서 (링크 자동 입력)

```
인플루언서가 https://grapplay.com/r/COACHKIM 공유
  → /r/:code 진입 → 코드를 로컬에 30일간 저장 + 클릭 로깅
  → /pricing 으로 이동 (로그인 상태면 계정에 즉시 연결)
  → 체크아웃에서 코드가 자동 입력·검증됨
  → 결제 완료 → 결제 금액의 30%가 커미션으로 적립 (pending)
  → 관리자가 /admin/referrals 에서 승인 → 지급 완료 처리
```

`?ref=CODE` 파라미터도 동일하게 동작합니다 (`ReferralAttributionHandler`가 모든 경로에서 수집).
저장된 코드는 주소창에서 제거되므로 사용자가 링크를 재공유해도 코드가 새어 나가지 않습니다.

### 친구 추천 (코드 직접 입력)

```
회원이 /invite 에서 자기 코드/링크 확인 후 공유
  → 친구가 체크아웃에서 코드 입력 (또는 링크로 자동 입력)
  → 친구가 첫 구독 결제 완료
  → 두 사람 모두 subscription_end_date 가 1개월 연장되고 알림 발송
```

무료 기간은 **현재 이용 기간이 끝난 다음부터** 이어 붙습니다. 이미 남은 유료 기간을
잡아먹지 않습니다.

---

## 2. 데이터 모델

`supabase/migrations/20260813_referral_system.sql`

| 테이블 | 역할 |
|---|---|
| `referral_codes` | 두 프로그램의 코드. `program`, `commission_rate`, `reward_months` 등 정책을 코드 단위로 보관 |
| `referral_clicks` | 링크 클릭 로그 (인플루언서 성과 분석) |
| `referral_attributions` | 회원 ↔ 코드 연결. **회원당 1건**, first-touch |
| `referral_conversions` | 결제 전환 + 커미션 원장 |
| `referral_rewards` | 친구 추천 무료 개월 지급 이력 |

무료 개월은 기존 `users.complimentary_start_date / complimentary_end_date` 구간에 반영되므로
**창작자 정산(`calculate_monthly_subscription_distribution`)에서 자동으로 제외**됩니다.
무료로 준 구독분이 창작자 수익 분배 대상으로 잡히지 않습니다.

---

## 3. 주요 함수

| 함수 | 호출 주체 | 설명 |
|---|---|---|
| `validate_referral_code(code)` | anon/로그인 | 코드 유효성 + 혜택 안내 문구 반환 |
| `log_referral_click(...)` | anon/로그인 | 클릭 로깅 |
| `attach_referral(code, source)` | 로그인 | 계정에 코드 연결 (전환 확정 후에는 변경 불가) |
| `ensure_friend_referral_code()` | 로그인 | 내 친구추천 코드 조회/발급 |
| `get_my_referral_summary()` | 로그인 | `/invite` 페이지용 요약 |
| `process_referral_conversion(...)` | **service_role 전용** | 결제 완료 후 커미션 적립 / 무료 개월 지급 |
| `grant_referral_free_months(...)` | 내부 전용 | 구독 만료일 + 무료 구간 연장 |
| `get_referral_codes_admin(program)` | 관리자 | 코드별 성과 |
| `create_influencer_code(...)` | 관리자 | 인플루언서 코드 발급 |
| `update_referral_conversion_status(...)` | 관리자 | 커미션 승인/지급/취소 |

`process_referral_conversion`, `grant_referral_free_months`는 `anon`/`authenticated`에서
EXECUTE 권한을 회수했습니다. 엣지 함수(service_role)만 호출할 수 있습니다.

---

## 4. 결제 연동 지점

| 파일 | 처리 |
|---|---|
| `supabase/functions/verify-portone-payment/index.ts` | 국내 결제 검증 후 전환 처리 |
| `supabase/functions/verify-paypal-payment/index.ts` | 해외 결제 검증 후 전환 처리 (USD → KRW 환산 1450) |
| `supabase/functions/portone-webhook/index.ts` | 구독 갱신 결제 시 `commission_scope='recurring'` 코드만 재적립 |

레퍼럴 처리는 결제 기록 이후에 실행되고 예외를 삼키므로, 레퍼럴 실패가 결제 완료 처리를
되돌리지 않습니다. 실패 시 엣지 함수 로그에 남습니다.

**멱등성**: `external_payment_id`에 부분 유니크 인덱스가 걸려 있어 엣지 함수가 재시도되어도
같은 결제로 두 번 적립되지 않습니다.

---

## 5. 어뷰징 방지

- 본인 코드 사용 차단 (`self_referral`)
- 회원당 어트리뷰션 1건, 전환 확정(`converted_at`) 이후 코드 변경 불가
- 피추천인 1인당 친구추천 보상 1회 (`rewarded_at`)
- 코드별 `max_uses`, `expires_at`, `is_active`
- 추천인별 보상 상한 `max_rewards_per_owner` (기본 무제한)
- 커미션은 즉시 지급이 아니라 `pending` → 관리자 승인 → 지급. 환불 건은 `void` 처리

---

## 6. 운영 가이드

### 인플루언서 온보딩

1. 인플루언서가 그래플레이에 회원가입
2. 관리자 → `/admin/referrals` → **코드 발급**
   - 소유자 검색 → 코드(예: `COACHKIM`) → 커미션 30% → 적용 범위 선택
3. 발급된 코드 행의 링크 아이콘으로 `https://grapplay.com/r/COACHKIM` 복사해 전달
4. 인플루언서는 `/invite`에서 자기 클릭/전환/정산 현황을 직접 확인

### 커미션 정산

1. `/admin/referrals` → **커미션 정산** 탭
2. 환불·취소 여부 확인 후 체크박스 선택 → **승인**
3. 송금 후 **지급 완료**로 변경 (`paid_at` 자동 기록)
4. 환불된 건은 **취소 처리**(`void`)

### 정책 변경

커미션 비율·적용 범위는 `referral_codes` 행 단위로 관리하므로 코드마다 다른 조건을 줄 수 있습니다.
친구 추천 보상 개월 수를 전체 변경하려면:

```sql
UPDATE referral_codes SET reward_months = 2 WHERE program = 'friend';
```

---

## 7. 배포 순서

1. 마이그레이션 적용
   ```
   supabase/migrations/20260813_referral_system.sql
   ```
   (기존 회원 전원에게 친구추천 코드를 백필하고, 신규 가입자용 트리거를 생성합니다)
2. 엣지 함수 재배포
   ```
   supabase functions deploy verify-portone-payment
   supabase functions deploy verify-paypal-payment
   supabase functions deploy portone-webhook
   ```
3. 프론트엔드 배포

### 배포 후 점검

- [ ] `/r/TESTCODE` 진입 → `/pricing`으로 이동하고 체크아웃에 코드가 자동 입력되는지
- [ ] 친구 코드로 구독 결제 → 양쪽 `subscription_end_date`가 1개월 늘어나는지
- [ ] 인플루언서 코드로 결제 → `/admin/referrals`에 30% 커미션이 `pending`으로 잡히는지
- [ ] 동일 결제 재시도 시 커미션이 중복 적립되지 않는지
