import { accountServiceStatus, platformMember, loginPlatformAccount, logoutSession, refreshSession, updatePlatformPreferences } from "../../../src/account/service.js";
import { API_SECURITY_HEADERS } from "../../../src/utils/security.js";
import { getRequestId } from "../../../src/utils/request.js";
import { communicationStatus } from "../../../src/communications/index.js";

const ACCESS_COOKIE = "sl_ce_access";
const REFRESH_COOKIE = "sl_ce_refresh";
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;
const MAX_BODY_BYTES = 16 * 1024;

function routeName(context) {
  const value = context.params?.path;
  if (Array.isArray(value)) return value.join("/");
  return String(value || "").replace(/^\/+|\/+$/g, "");
}

function cookieMap(request) {
  const raw = request.headers.get("Cookie") || "";
  const map = new Map();
  raw.split(";").forEach((part) => {
    const index = part.indexOf("=");
    if (index < 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) map.set(key, decodeURIComponent(value));
  });
  return map;
}

function sessionCookies(body) {
  const access = String(body?.access_token || "");
  const refresh = String(body?.refresh_token || "");
  if (!access || !refresh) return [];
  const accessAge = Math.max(60, Number(body?.expires_in) || 3600);
  return [
    `${ACCESS_COOKIE}=${encodeURIComponent(access)}; Path=/; Max-Age=${accessAge}; HttpOnly; Secure; SameSite=Lax`,
    `${REFRESH_COOKIE}=${encodeURIComponent(refresh)}; Path=/; Max-Age=${REFRESH_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
  ];
}

function clearCookies() {
  return [
    `${ACCESS_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${REFRESH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  ];
}

function json(body, status = 200, requestId, cookies = []) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...API_SECURITY_HEADERS,
  });
  if (requestId) headers.set("X-Request-Id", requestId);
  cookies.forEach((value) => headers.append("Set-Cookie", value));
  return new Response(JSON.stringify(body), { status, headers });
}

function ok(data, requestId, status = 200, cookies = []) {
  return json({ success: true, data }, status, requestId, cookies);
}

function fail(code, message, status, requestId, cookies = []) {
  return json({ success: false, error: { code, message }, requestId }, status, requestId, cookies);
}

function providerMessage(result, fallback) {
  const message = String(result?.body?.msg || result?.body?.message || result?.body?.error_description || "").trim();
  if (/already registered/i.test(message)) return "An account already exists for this email address.";
  if (/invalid login credentials/i.test(message)) return "Email or password is incorrect.";
  if (/email not confirmed/i.test(message)) return "Verify your email before signing in.";
  if (/token.*expired|expired.*token|invalid.*token/i.test(message)) return "That verification code is invalid or has expired.";
  if (/rate limit/i.test(message)) return "Too many requests. Please try again shortly.";
  return fallback;
}

function sameOriginAllowed(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

async function bodyJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) return { ok: false, reason: "too_large" };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return { ok: false, reason: "too_large" };
    return { ok: true, value: text ? JSON.parse(text) : {} };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

async function authenticatedSession(request, env) {
  const cookies = cookieMap(request);
  const access = cookies.get(ACCESS_COOKIE) || "";
  const refresh = cookies.get(REFRESH_COOKIE) || "";
  if (access) {
    const member=await platformMember(access,env);
    if(member.ok)return {...member,access,cookies:[]};
    if(member.status!==401)return {...member,cookies:member.status===403?clearCookies():[]};
  }
  if(!refresh)return {ok:false,status:401,cookies:clearCookies()};
  const refreshed=await refreshSession(refresh,env);
  if(!refreshed.ok||!refreshed.body?.access_token||!refreshed.body?.refresh_token){
    const unavailable=refreshed.status===0||refreshed.status>=500;
    return {ok:false,status:unavailable?503:401,cookies:unavailable?[]:clearCookies()};
  }
  const member=await platformMember(refreshed.body.access_token,env);
  if(!member.ok)return {...member,cookies:member.status===503?sessionCookies(refreshed.body):clearCookies()};
  return {...member,access:refreshed.body.access_token,cookies:sessionCookies(refreshed.body)};
}
function sessionFailure(session,requestId){
  return fail(session.status===503?"IDENTITY_UNAVAILABLE":session.status===403?"PLATFORM_PROFILE_REQUIRED":"NOT_AUTHENTICATED",
    session.status===503?"SautiLink identity service is temporarily unavailable.":session.status===403?"Complete your SautiLink profile on sautilink.com before using Cloud Engine accounts.":"Sign in to continue.",
    session.status||401,requestId,session.cookies||[]);
}

export async function onRequest(context) {
  const { request, env } = context;
  const requestId = getRequestId(request);
  const route = routeName(context);
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: API_SECURITY_HEADERS });
  if (["POST", "PATCH", "PUT", "DELETE"].includes(method) && !sameOriginAllowed(request)) {
    return fail("ORIGIN_NOT_ALLOWED", "Cross-origin account changes are not allowed.", 403, requestId);
  }

  if (route === "status" && method === "GET") {
    const status = accountServiceStatus(env);
    const communications = communicationStatus(env);
    return ok({
      available: status.publicReady,
      identityProvider: "SautiLink Platform",
      emailOtpLength: status.emailOtpLength,
      communications: {
        authEmailTransport: communications.authEmailTransport,
        transactionalEmailReady: communications.transactionalEmailReady,
        whatsappReady: communications.whatsappReady,
        marketingProviderConfigured: communications.marketingProviderConfigured,
      },
    }, requestId);
  }

  if (["username","signup","verify","resend","profile/setup"].includes(route)) {
    return fail("PLATFORM_ACCOUNT_REQUIRED","Create, verify and manage your SautiLink identity on sautilink.com.",410,requestId);
  }

  if (route === "login" && method === "POST") {
    const parsed = await bodyJson(request);
    if (!parsed.ok) return fail("INVALID_REQUEST", "Invalid login request.", 400, requestId);
    const result = await loginPlatformAccount(parsed.value?.identifier ?? parsed.value?.email, parsed.value?.password, env);
    if (!result.ok) {
      const unavailable=result.status===503, profile=result.status===403;
      return fail(unavailable?"IDENTITY_UNAVAILABLE":profile?"PLATFORM_PROFILE_REQUIRED":"LOGIN_FAILED",
        unavailable?"SautiLink identity service is temporarily unavailable.":profile?"Complete your SautiLink profile on sautilink.com before signing in.":result.status===429?"Too many requests. Try again shortly.":"Incorrect email/username or password.",
        result.status||401,requestId);
    }
    return ok({ signedIn: true, next: "/account/" }, requestId, 200, sessionCookies(result.body));
  }

  if (route === "logout" && method === "POST") {
    const cookies = cookieMap(request);
    await logoutSession(cookies.get(ACCESS_COOKIE), env);
    return ok({ signedOut: true }, requestId, 200, clearCookies());
  }

  if (route === "me" && method === "GET") {
    const session = await authenticatedSession(request, env);
    if (!session.ok) return sessionFailure(session, requestId);
    const user = session.user;
    return ok({
      id: user.id,
      email: user.email || "",
      emailVerified: Boolean(user.email_confirmed_at),
      emailVerifiedAt: user.email_confirmed_at || null,
      createdAt: user.created_at || null,
    }, requestId, 200, session.cookies);
  }

  if (route === "profile" && method === "GET") {
    const session = await authenticatedSession(request, env);
    if (!session.ok) return sessionFailure(session, requestId);
    return ok({ profile: session.profile }, requestId, 200, session.cookies);
  }

  if (route === "profile" && method === "PATCH") {
    const session = await authenticatedSession(request, env);
    if (!session.ok) return sessionFailure(session, requestId);
    const parsed = await bodyJson(request);
    if (!parsed.ok) return fail("INVALID_REQUEST", "Invalid profile update.", 400, requestId, session.cookies);
    const result = await updatePlatformPreferences(session.user.id, session.access, parsed.value, env);
    if (!result.ok) {
      const message = result.status === 409 ? "That username is already taken." : (result.message || "Unable to update your profile.");
      return fail(result.status === 409 ? "USERNAME_TAKEN" : "PROFILE_UPDATE_FAILED", message, result.status || 400, requestId, session.cookies);
    }
    const updated = Array.isArray(result.body) ? result.body[0] : null;
    return ok({ profile: {...session.profile, email_updates: updated?.email_updates ?? parsed.value.emailUpdates} }, requestId, 200, session.cookies);
  }

  return fail("NOT_FOUND", "The requested account endpoint does not exist.", 404, requestId);
}
