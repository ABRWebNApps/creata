-- Free accounts receive one additional search credit in each UTC calendar month.
-- Apply after migration 14; safe to re-run.

ALTER TABLE public.user_plans
  ADD COLUMN IF NOT EXISTS free_credit_month DATE;

-- Repair current free accounts and mark this month's allowance without double-crediting
-- users who already received migration 14's one-time starter credit.
UPDATE public.user_plans up
SET credits_remaining = GREATEST(COALESCE(up.credits_remaining, 0), 1),
    free_credit_month = date_trunc('month', NOW() AT TIME ZONE 'UTC')::date,
    updated_at = NOW()
FROM auth.users u
WHERE u.id = up.user_id
  AND u.email_confirmed_at IS NOT NULL
  AND up.plan = 'free'
  AND up.status = 'active'
  AND (up.free_credit_month IS NULL OR up.free_credit_month < date_trunc('month', NOW() AT TIME ZONE 'UTC')::date);

-- Ensure confirmed accounts without a plan row receive this month's allowance.
INSERT INTO public.user_plans
  (user_id, plan, credits_remaining, total_purchased, status, free_credit_month)
SELECT u.id, 'free', 1, 0, 'active', date_trunc('month', NOW() AT TIME ZONE 'UTC')::date
FROM auth.users u
LEFT JOIN public.user_plans up ON up.user_id = u.id
WHERE up.user_id IS NULL
  AND u.email_confirmed_at IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- Keep the email-verification grant and stamp the month so a new account
-- cannot receive both a starter credit and a second credit in the same month.
CREATE OR REPLACE FUNCTION public.grant_starter_credits_on_verified()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.user_plans
    (user_id, plan, credits_remaining, total_purchased, status, free_credit_month)
  VALUES (NEW.id, 'free', 1, 0, 'active', date_trunc('month', NOW() AT TIME ZONE 'UTC')::date)
  ON CONFLICT (user_id) DO UPDATE
    SET credits_remaining = GREATEST(COALESCE(public.user_plans.credits_remaining, 0), 1),
        free_credit_month = date_trunc('month', NOW() AT TIME ZONE 'UTC')::date,
        updated_at = NOW()
    WHERE public.user_plans.total_purchased = 0
      AND public.user_plans.plan = 'free'
      AND public.user_plans.status = 'active';

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.refresh_monthly_free_credit(p_user_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current_month CONSTANT DATE := date_trunc('month', NOW() AT TIME ZONE 'UTC')::date;
  v_credits INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RETURN 0;
  END IF;

  UPDATE public.user_plans up
  SET credits_remaining = COALESCE(up.credits_remaining, 0) + CASE
        WHEN up.free_credit_month IS NULL THEN 1
        ELSE GREATEST(
          1,
          (EXTRACT(YEAR FROM v_current_month)::INTEGER - EXTRACT(YEAR FROM up.free_credit_month)::INTEGER) * 12
          + EXTRACT(MONTH FROM v_current_month)::INTEGER - EXTRACT(MONTH FROM up.free_credit_month)::INTEGER
        )
      END,
      free_credit_month = v_current_month,
      updated_at = NOW()
  WHERE up.user_id = p_user_id
    AND up.plan = 'free'
    AND up.status = 'active'
    AND (up.free_credit_month IS NULL OR up.free_credit_month < v_current_month)
  RETURNING up.credits_remaining INTO v_credits;

  IF FOUND THEN
    RETURN v_credits;
  END IF;

  SELECT COALESCE(up.credits_remaining, 0)
  INTO v_credits
  FROM public.user_plans up
  WHERE up.user_id = p_user_id;

  RETURN COALESCE(v_credits, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_monthly_free_credit(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_monthly_free_credit(UUID) TO service_role;
