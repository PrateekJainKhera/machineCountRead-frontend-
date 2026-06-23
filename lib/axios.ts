import axios, { AxiosError } from "axios";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/**
 * Single configured axios client for the whole app.
 *
 * No global Content-Type is set on purpose — axios infers `application/json`
 * for plain-object bodies and the correct `multipart/form-data` boundary for
 * FormData uploads automatically.
 */
export const http = axios.create({
  baseURL: API_BASE,
});

// ─── Auth tokens (ready for the two logins: company + user) ──────────────────
// Login pages just call setCompanyToken() / setUserToken() after authenticating;
// the request interceptor below attaches them to every call automatically.

const COMPANY_TOKEN_KEY = "mcr_company_token";
const USER_TOKEN_KEY = "mcr_user_token";

export const auth = {
  setCompanyToken: (t: string) => localStorage.setItem(COMPANY_TOKEN_KEY, t),
  setUserToken: (t: string) => localStorage.setItem(USER_TOKEN_KEY, t),
  getCompanyToken: () =>
    typeof window !== "undefined" ? localStorage.getItem(COMPANY_TOKEN_KEY) : null,
  getUserToken: () =>
    typeof window !== "undefined" ? localStorage.getItem(USER_TOKEN_KEY) : null,
  clear: () => {
    localStorage.removeItem(COMPANY_TOKEN_KEY);
    localStorage.removeItem(USER_TOKEN_KEY);
  },
};

// ─── Request interceptor — attach auth on every request (one place) ──────────
http.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const userToken = localStorage.getItem(USER_TOKEN_KEY);
    const companyToken = localStorage.getItem(COMPANY_TOKEN_KEY);
    // User identity → standard Bearer; company/tenant → its own header.
    if (userToken) config.headers.Authorization = `Bearer ${userToken}`;
    if (companyToken) config.headers["X-Company-Token"] = companyToken;
  }
  return config;
});

// ─── Response interceptor — normalise errors to a thrown Error(message) ──────
// Keeps every existing `catch (err) { err.message }` working, and gives one
// place to handle 401 (redirect to login) once auth lands.
http.interceptors.response.use(
  (res) => res,
  (error: AxiosError<{ detail?: string }>) => {
    // if (error.response?.status === 401) { auth.clear(); /* redirect to login */ }
    const detail =
      error.response?.data?.detail ||
      error.response?.statusText ||
      error.message ||
      "Request failed";
    return Promise.reject(new Error(detail));
  }
);
