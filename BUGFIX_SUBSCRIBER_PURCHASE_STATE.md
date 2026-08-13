# [버그 리포트] 구독자 강의 구매 상태 표시 오류 (체크아웃 30% 할인 ↔ 상세페이지 "구매 완료")

- 작성일: 2026-08-13
- 대상: 프론트엔드 + Supabase Edge Function
- 심각도: **High** (결제 전환 차단 + 정산 데이터 누락 동반)
- 관련 화면: 강의 상세(`/courses/:id`), 결제(`/checkout/course/:id`), 내 라이브러리

---

## 1. 증상

구독 중인 회원이 개별 강의를 구매하려고 할 때, 두 화면의 상태 표시가 서로 어긋납니다.

| 화면 | 표시 | 의미 |
|---|---|---|
| 체크아웃 | "연간 구독자 30% 할인" 배지 + 할인 금액 | **아직 안 산 상품** 이라는 전제 |
| 강의 상세 | "구매 완료" (비활성 버튼) | **이미 산 상품** 이라는 전제 |

결과적으로 구독자는 강의 상세 페이지에서 구매 버튼을 누를 수 없고, 30% 할인가로 단품(평생 소장)을 구매할 경로가 막힙니다.

---

## 2. 코드에서 확인된 원인

원인은 하나가 아니라 **세 겹**입니다. 셋 다 고쳐야 증상이 완전히 사라집니다.

### 원인 A. 결제가 기록되는 테이블과, 소유 여부를 판정하는 테이블이 다름 (핵심)

**결제 성공 시 쓰는 테이블 → `course_enrollments`**

| 파일 | 라인 | 내용 |
|---|---|---|
| `supabase/functions/verify-portone-payment/index.ts` | 165–172 | `mode === 'course'` → `course_enrollments.upsert` |
| `supabase/functions/verify-portone-payment/index.ts` | 206–212 | 번들 구매 → `course_enrollments.upsert` |
| `supabase/functions/verify-paypal-payment/index.ts` | 74–82, 116–122 | `course_enrollments.upsert` |
| `supabase/functions/stripe-webhook/index.ts` | 132–139, 271–279 | `course_enrollments.insert / upsert` |

**소유 여부를 읽는 곳 → `user_courses`**

| 파일 | 라인 | 내용 |
|---|---|---|
| `lib/api.ts` | 1007–1020 | `checkCourseOwnership()` — `user_courses` 조회 |
| `lib/api.ts` | 1022–1056 | `getUserCourses()` (내 라이브러리) — `user_courses` 조회 |
| `lib/api.ts` | 2530–2553 | `enrollInCourse()` (무료 강의) — `user_courses` **insert** |
| `lib/api.ts` | 2115, 3463 | 크리에이터 매출 / 유저 누적 결제액 집계 — `user_courses` |
| `lib/api.ts` | 4477 | 구독 정산 중복 공제(구매한 콘텐츠 제외) — `user_courses` |
| `supabase/migrations/20240113_subscription_distribution.sql` | 84, 130 | 월별 정산 함수 — `user_courses` LEFT JOIN |

즉 **쓰기는 `course_enrollments`, 읽기는 `user_courses`** 로 갈라져 있습니다.
반대로 무료 강의 소장(`enrollInCourse`)만 `user_courses`에 쌓입니다.

이 불일치가 만들어내는 파생 문제(같은 뿌리):

1. 실제로 결제한 유저도 강의 상세에서 계속 "단품 평생 소장하기" 버튼을 봄 → **중복 결제 위험**
2. 결제한 강의가 **내 라이브러리에 안 뜸** (`getUserCourses`)
3. 크리에이터 정산/매출 집계에 **단품 판매가 0원으로 잡힘** (`lib/api.ts:2115`)
4. 구독 정산 시 "이미 구매한 콘텐츠는 구독 매출에서 제외" 로직이 동작하지 않아 **이중 지급**

> ⚠️ 운영 DB 확인 필요 사항
> 현재 코드만으로는 `ownsCourse`가 구독자에게 `true`가 되는 경로가 없습니다(`user.ownedVideoIds`는 `contexts/AuthContext.tsx:167`에서 항상 `[]`로 고정됨).
> 따라서 **운영 DB에서 `user_courses`가 뷰(View)이거나, 구독 시작 시 `user_courses`에 행을 넣는 트리거/배치가 존재할 가능성**이 높습니다. 아래 4번 항목의 SQL로 먼저 확인해 주세요.
> (검증 시도는 했으나 현재 세션에 연결된 Supabase 프로젝트에는 해당 테이블이 없어 운영 DB 대조를 못 했습니다.)

### 원인 B. "구독자" 판정 기준이 화면마다 다름

| 위치 | 판정 기준 |
|---|---|
| `pages/Checkout.tsx:234–247` | `subscriptions` 테이블에서 `status='active'` **AND `plan_interval='year'`** |
| `pages/CourseDetail.tsx:135–151` | `users.is_subscriber` OR `is_complimentary_subscription` OR `is_admin` |
| `contexts/AuthContext.tsx:160–166` | 위와 동일 + 특정 이메일 하드코딩 |

같은 사람이 화면에 따라 구독자였다가 아니었다가 합니다.

- 월간 구독자 / 무료 제공(complimentary) 구독자 / 관리자 → 상세페이지에선 구독자로 취급되지만 **체크아웃에선 할인 0원**
- `subscriptions` 행만 있고 `users.is_subscriber` 동기화가 안 된 유저 → **할인은 받지만 시청 권한은 없음**

또한 `pages/CourseDetail.tsx:980`에서 구독자에게는 대체 CTA(멤버십 안내)까지 숨기고 있어, 구독자 화면에는 아무 행동 유도도 남지 않습니다.

### 원인 C. UI가 "구독 시청권"과 "단품 평생 소장"을 구분하지 않음

`pages/CourseDetail.tsx:963–978`의 구매 박스는 `ownsCourse` 하나로 2분기만 합니다.

```tsx
{ownsCourse ? (
    <Button disabled>{isFree ? '라이브러리에 있음' : '구매 완료'}</Button>
) : (
    <Button onClick={handlePurchase}>단품 평생 소장하기</Button>
)}
```

이 서비스의 권한 모델은 실제로 3가지(**구독 시청권 / 단품 평생 소장 / 미보유**)인데, UI에는 2가지 상태만 있습니다.
그래서 "구독으로 지금 볼 수 있음 + 평생 소장은 30% 할인가로 별도 구매 가능"이라는 상태를 표현할 자리가 없습니다.
(`canWatchLesson()`은 `pages/CourseDetail.tsx:294–302`에서 구독자에게 시청을 허용하므로, 시청 권한과 소장 권한이 코드상 이미 분리돼 있습니다.)

---

## 3. 수정 방안

### 3-1. (필수) 소유 판정 소스를 하나로 통일

**권장: `course_enrollments`로 단일화** — 실제 결제 3사(포트원/페이팔/스트라이프)가 모두 여기에 쓰고 있으므로 이쪽이 사실상의 원장입니다.

1. 데이터 이관 (한 번만)

```sql
INSERT INTO course_enrollments (user_id, course_id, enrolled_at)
SELECT user_id, course_id, COALESCE(purchased_at, now())
FROM user_courses
ON CONFLICT (user_id, course_id) DO NOTHING;
```

2. `price_paid`가 정산에 쓰이므로 `course_enrollments`에 금액 컬럼 추가 후 백필

```sql
ALTER TABLE course_enrollments ADD COLUMN IF NOT EXISTS price_paid integer DEFAULT 0;

UPDATE course_enrollments ce
SET price_paid = uc.price_paid
FROM user_courses uc
WHERE ce.user_id = uc.user_id AND ce.course_id = uc.course_id;
```

3. Edge Function 3곳에서 `upsert` 시 `price_paid`(실제 결제 금액)도 함께 기록하도록 수정
4. 아래 읽기 지점을 전부 `course_enrollments`로 교체
   - `lib/api.ts`: 1007(`checkCourseOwnership`), 1025(`getUserCourses`), 2115, 2249, 3463, 4477
   - `lib/api.ts:2530` `enrollInCourse()` — 무료 강의도 `course_enrollments`에 기록
   - `supabase/migrations/20240113_subscription_distribution.sql:84,130`, `supabase/migrations/20260210_complimentary_period.sql:126,176`, `supabase/update_combat_power_v2.sql:28`
5. 이관 확인 후 `user_courses`는 남겨두되(롤백용) 신규 쓰기 금지, 다음 배포에서 제거

**핫픽스만 먼저 나가야 한다면** — `checkCourseOwnership`이 두 테이블을 모두 보게 합니다. (근본 해결은 아님, 정산 문제는 그대로 남음)

```ts
export async function checkCourseOwnership(userId: string, courseId: string): Promise<boolean> {
    const [legacy, enrolled] = await Promise.all([
        supabase.from('user_courses').select('user_id')
            .eq('user_id', userId).eq('course_id', courseId).maybeSingle(),
        supabase.from('course_enrollments' as any).select('user_id')
            .eq('user_id', userId).eq('course_id', courseId).maybeSingle(),
    ]);
    return !!legacy.data || !!enrolled.data;
}
```

### 3-2. (필수) 구독 상태 판정 공통화

`lib/api.ts`에 단일 함수를 만들고, `CourseDetail` / `Checkout` / `AuthContext`가 모두 이것만 쓰게 합니다.

```ts
export type SubscriptionState = {
    isSubscribed: boolean;      // 시청 권한
    planInterval: 'month' | 'year' | null;
    isYearly: boolean;          // 30% 할인 대상
    isComplimentary: boolean;
    isAdmin: boolean;
};

export async function getSubscriptionState(userId: string): Promise<SubscriptionState> {
    const [{ data: u }, { data: sub }] = await Promise.all([
        supabase.from('users')
            .select('is_subscriber, is_complimentary_subscription, is_admin')
            .eq('id', userId).maybeSingle(),
        supabase.from('subscriptions')
            .select('plan_interval, status')
            .eq('user_id', userId).eq('status', 'active').maybeSingle(),
    ]);

    const planInterval = (sub?.plan_interval as 'month' | 'year') ?? null;
    return {
        isSubscribed: !!(u?.is_subscriber || u?.is_complimentary_subscription || u?.is_admin || planInterval),
        planInterval,
        isYearly: planInterval === 'year',
        isComplimentary: !!u?.is_complimentary_subscription,
        isAdmin: !!u?.is_admin,
    };
}
```

- `pages/Checkout.tsx:234–247`의 인라인 조회를 이 함수로 교체
- `pages/CourseDetail.tsx:135–151`의 직접 DB 조회도 이 함수로 교체
- **할인 대상 정책을 명확히 확정해 주세요.** 현재 코드는 "연간 구독자만 30%"입니다. 월간 구독자에게도 줄 것인지 결정 필요 → 결정된 정책을 `isYearly` 대신 `isDiscountEligible` 한 곳에서만 판단하게 합니다.

### 3-3. (필수) 강의 상세 구매 박스 3분기

`pages/CourseDetail.tsx:963–994` 교체안:

```tsx
{ownsCourse ? (
    // 1) 단품 소장 완료
    <Button disabled className="...">
        <CheckCircle className="w-5 h-5 mr-2 text-violet-500" />
        {isFree ? '라이브러리에 있음' : '구매 완료'}
    </Button>
) : (actualIsSubscribed ?? isSubscribed) && !course?.isSubscriptionExcluded ? (
    // 2) 구독 시청 가능 + 단품은 할인가로 구매 유도
    <>
        <div className="w-full h-12 rounded-full bg-violet-500/10 border border-violet-500/30
                        flex items-center justify-center gap-2 text-violet-300 font-bold text-sm">
            <Zap className="w-4 h-4 fill-current" /> 멤버십으로 시청 중
        </div>
        {!isFree && (
            <Button onClick={handlePurchase} disabled={purchasing} className="...">
                {purchasing ? '처리 중...'
                    : isDiscountEligible
                        ? '평생 소장하기 (구독자 30% 할인)'
                        : '단품 평생 소장하기'}
            </Button>
        )}
        <p className="text-[11px] text-center text-zinc-500 mt-3">
            구독이 끝나도 계속 볼 수 있게 평생 소장으로 보관할 수 있어요.
        </p>
    </>
) : (
    // 3) 미보유 / 비구독
    <Button onClick={handlePurchase} disabled={purchasing} className="...">
        {purchasing ? '처리 중...' : course?.price === 0 ? '지금 무료 소장하기' : '단품 평생 소장하기'}
    </Button>
)}
```

추가로, 할인 대상자에게는 가격 영역(`pages/CourseDetail.tsx:957–960`)에 정가 취소선 + 할인가를 함께 보여주면 체크아웃 금액과 일치해 혼선이 없어집니다.

### 3-4. (별건이지만 같이 처리 권장) 결제 금액 서버 검증 부재 — 보안

할인 금액이 **클라이언트에서 계산되어 그대로 서버로 전달**됩니다.

- 계산: `pages/Checkout.tsx:244` `Math.round(originalAmount * 0.3)`
- 전송: `pages/Checkout.tsx:633, 692, 713` → `amount: discountedAmount`
- 검증: `supabase/functions/verify-portone-payment/index.ts:157–159` 은 `status === 'PAID'`만 확인하고, **결제 금액이 상품 정가/할인 정책과 맞는지 대조하지 않음**

→ 요청을 조작하면 임의 금액 결제로 강의 소유권을 얻을 수 있습니다.
Edge Function에서 `mode`+`id`로 정가를 다시 조회하고, 서버가 구독 상태를 확인해 기대 금액을 재계산한 뒤 PG 실결제 금액(`paymentDetails.amount.total`)과 대조하도록 수정해 주세요. 쿠폰 할인도 서버에서 재검증해야 합니다.

---

## 4. 배포 전 운영 DB 확인용 SQL

```sql
-- (1) user_courses가 테이블인지 뷰인지 확인 (뷰라면 구독자 행이 섞여 들어올 수 있음)
SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('user_courses', 'course_enrollments', 'subscriptions');

-- (2) user_courses에 붙은 트리거 확인 (구독 시 자동 grant가 있는지)
SELECT tgname, pg_get_triggerdef(oid)
FROM pg_trigger
WHERE tgrelid = 'user_courses'::regclass AND NOT tgisinternal;

-- (3) 두 테이블 간 불일치 규모
SELECT
  (SELECT count(*) FROM user_courses)        AS user_courses_rows,
  (SELECT count(*) FROM course_enrollments)  AS enrollment_rows,
  (SELECT count(*) FROM course_enrollments ce
     WHERE NOT EXISTS (SELECT 1 FROM user_courses uc
                       WHERE uc.user_id = ce.user_id AND uc.course_id = ce.course_id))
                                             AS paid_but_missing_in_user_courses;

-- (4) 결제 이력 없이 소유로 잡힌 케이스 (구독자에게 '구매 완료'가 뜨는 원인 후보)
SELECT uc.user_id, uc.course_id, uc.price_paid, u.is_subscriber, u.is_complimentary_subscription
FROM user_courses uc
JOIN users u ON u.id = uc.user_id
WHERE u.is_subscriber = true
  AND NOT EXISTS (
    SELECT 1 FROM course_enrollments ce
    WHERE ce.user_id = uc.user_id AND ce.course_id = uc.course_id
  )
LIMIT 50;

-- (5) 구독자 판정 두 기준의 불일치 유저
SELECT u.id, u.email, u.is_subscriber, u.is_complimentary_subscription,
       s.plan_interval, s.status
FROM users u
LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'
WHERE (u.is_subscriber = true AND s.id IS NULL)
   OR (u.is_subscriber IS NOT TRUE AND s.id IS NOT NULL)
LIMIT 50;
```

(4)의 결과가 나온다면 → 구독 시 `user_courses`에 행이 들어가고 있다는 뜻이므로, 그 경로(트리거/배치/관리자 스크립트)를 제거하는 것이 최우선 수정입니다.

---

## 5. QA 체크리스트

| # | 케이스 | 기대 결과 |
|---|---|---|
| 1 | 연간 구독자 · 미구매 강의 상세 | "멤버십으로 시청 중" + "평생 소장하기 (구독자 30% 할인)" 노출, 재생 가능 |
| 2 | 연간 구독자 · 위 강의 결제 진행 | 체크아웃 30% 할인 금액과 상세페이지 표시 금액 일치 |
| 3 | 결제 완료 직후 강의 상세 재진입 | "구매 완료" 표시 |
| 4 | 결제 완료 후 내 라이브러리 | 해당 강의 노출 |
| 5 | 결제 완료 후 크리에이터 대시보드 매출 | 결제 금액(할인 후) 반영 |
| 6 | 월간 구독자 상세 페이지 | 확정된 할인 정책대로 표시(체크아웃과 동일) |
| 7 | 무료 제공(complimentary) 구독자 | 시청 가능, 구매 상태 표시가 체크아웃과 일치 |
| 8 | 비구독 · 미구매 | "단품 평생 소장하기" + "멤버십 구독으로 전체 시청" 둘 다 노출 |
| 9 | 구독 제외 강의(`isSubscriptionExcluded`) | 구독자에게도 구매 버튼 노출, 시청 잠김 |
| 10 | 무료 강의 소장 | "라이브러리에 있음" 표시, `course_enrollments`에 기록 |
| 11 | 번들 구매 후 포함 강의 상세 | 전부 "구매 완료" |
| 12 | 금액 조작 요청(음수/1원) | Edge Function에서 거부 (3-4 적용 후) |

---

## 6. 우선순위 제안

1. **P0** — 4번의 SQL로 운영 DB 실태 확인 → 구독자에게 `user_courses` 행이 생기는 경로가 있으면 즉시 차단
2. **P0** — 3-1 소유 판정 테이블 통일 (중복 결제 + 정산 누락이 걸려 있음)
3. **P1** — 3-2 / 3-3 구독 상태 판정 통일 및 3분기 UI
4. **P1** — 3-4 결제 금액 서버 검증
