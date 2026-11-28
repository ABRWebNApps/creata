-- 14_email_verification_starter_credits.sql
-- Fix list items 6b and 8.
--
-- 8  New accounts got no free leads: credit assignment depended on frontend code
--    that could fail silently. Ownership of profile creation and starter credits
--    moves into Postgres, on auth.users.
-- 6b Unverified accounts could reach the dashboard. The starter credits are now
--    granted only once the address is confirmed, so an unverified account never
--    holds or spends a lead. Combined with the code gate in lib/require-verified.ts
--    and the client gate in lib/auth-context.tsx, unverified signups cannot get in.
--
-- Idempotent: safe to re-run. Run in the Supabase SQL editor (or via the CLI)
-- against the project whose NEXT_PUBLIC_SUPABASE_URL is in .env.local.
--
-- NOTE: the starter credit value is 1, matching the existing product copy
-- ("one free credit" on /pricing) and the previous handle_new_user(). Change
-- v_starter_credits below if the free tier changes.

-- 1. Create the plan row on signup, with no credits yet.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.user_plans (user_id, plan, credits_remaining, total_purchased, status)
  VALUES (NEW.id, 'free', 0, 0, 'active')
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 2. Grant the starter credits only after the address is confirmed.
CREATE OR REPLACE FUNCTION public.grant_starter_credits_on_verified()
RETURNS TRIGGER AS $$
DECLARE
  v_starter_credits CONSTANT INTEGER := 1;
BEGIN
  -- Fires on the UPDATE Supabase makes when the user confirms, or on insert when
  -- the project has "Confirm email" disabled (email_confirmed_at set from birth).
  IF NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.user_plans (user_id, plan, credits_remaining, total_purchased, status)
  VALUES (NEW.id, 'free', v_starter_credits, 0, 'active')
  ON CONFLICT (user_id) DO UPDATE
    SET credits_remaining = GREATEST(public.user_plans.credits_remaining, v_starter_credits),
        updated_at = NOW()
    WHERE public.user_plans.total_purchased = 0;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_verified ON auth.users;
CREATE TRIGGER on_auth_user_verified
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.grant_starter_credits_on_verified();

-- 3. One-time repair: existing confirmed users who never received the starter
--    credit (the reported symptom of item 8). Unverified rows are left alone.
UPDATE public.user_plans up
SET credits_remaining = 1,
    updated_at = NOW()
FROM auth.users u
WHERE u.id = up.user_id
  AND u.email_confirmed_at IS NOT NULL
  AND up.total_purchased = 0
  AND up.credits_remaining = 0;

-- 4. Repair: confirmed users with no plan row at all.
INSERT INTO public.user_plans (user_id, plan, credits_remaining, total_purchased, status)
SELECT u.id, 'free', 1, 0, 'active'
FROM auth.users u
LEFT JOIN public.user_plans up ON up.user_id = u.id
WHERE up.user_id IS NULL
  AND u.email_confirmed_at IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;
