const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

async function request(path, accessToken, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...options.headers,
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (networkError) {
    throw new Error(
      `Could not reach the API at ${API_URL}. Make sure the server container is running on port 4000 and try again. (${networkError.message})`,
    );
  }

  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.blob();
  if (!response.ok) {
    throw new Error(
      body instanceof Blob
        ? `Request failed (${response.status})`
        : body.error || `Request failed (${response.status})`,
    );
  }
  return body;
}

function queryString(values) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const result = query.toString();
  return result ? `?${result}` : "";
}

export function getApiUrl() {
  return API_URL;
}

export function getCurrentProfile(accessToken) {
  return request("/api/auth/me", accessToken);
}

export function getMembershipApplications(accessToken) {
  return request("/api/members", accessToken);
}

export function createMembershipApplication(accessToken, requestedPlan) {
  return request("/api/members", accessToken, {
    method: "POST",
    body: JSON.stringify({ requestedPlan }),
  });
}

export function getPlans(accessToken, includeInactive = false) {
  return request(`/api/plans${queryString({ includeInactive: includeInactive ? "true" : "" })}`, accessToken);
}

export function getPlanFeeQuote(planCode, startDate = "") {
  return request(`/api/plans/${encodeURIComponent(planCode)}/fee-quote${queryString({ startDate })}`);
}

export function createPlan(accessToken, plan) {
  return request("/api/plans", accessToken, {
    method: "POST",
    body: JSON.stringify(plan),
  });
}

export function updatePlan(accessToken, planId, updates) {
  return request(`/api/plans/${encodeURIComponent(planId)}`, accessToken, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function getApplicationsForReview(accessToken, status = "") {
  return request(`/api/approvals/pending${queryString({ status })}`, accessToken);
}

export function reviewApplication(accessToken, applicationId, decision, values = {}) {
  return request(`/api/approvals/${encodeURIComponent(applicationId)}/review`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ decision, ...values }),
  });
}

export function getApplicationHistory(accessToken, applicationId) {
  return request(`/api/approvals/applications/${encodeURIComponent(applicationId)}/history`, accessToken);
}

export function getMemberships(accessToken, status = "") {
  return request(`/api/approvals/memberships${queryString({ status })}`, accessToken);
}

export function getMembershipHistory(accessToken, membershipId) {
  return request(`/api/approvals/memberships/${encodeURIComponent(membershipId)}/history`, accessToken);
}

export function updateMembership(accessToken, membershipId, action, values = {}) {
  const method = action === "renew" ? "POST" : "PATCH";
  return request(
    `/api/approvals/memberships/${encodeURIComponent(membershipId)}/${action}`,
    accessToken,
    { method, body: JSON.stringify(values) },
  );
}

export function createPayment(accessToken, payment) {
  return request("/api/payments", accessToken, {
    method: "POST",
    body: JSON.stringify(payment),
  });
}

export function getPayments(accessToken) {
  return request("/api/payments", accessToken);
}

export function refundPayment(accessToken, paymentId, reason) {
  return request(`/api/payments/${encodeURIComponent(paymentId)}/refund`, accessToken, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function getMemberCard(accessToken, memberId) {
  return request(`/api/members/${encodeURIComponent(memberId)}/card`, accessToken);
}

export function getMemberCardSvg(accessToken, memberId) {
  return request(`/api/members/${encodeURIComponent(memberId)}/card?format=svg`, accessToken, {
    headers: { Accept: "image/svg+xml" },
  });
}

export function getNotifications(accessToken) {
  return request("/api/notifications", accessToken);
}

export function getNotificationEventLog(accessToken, limit = 30) {
  return request(`/api/notifications/event-log${queryString({ limit })}`, accessToken);
}

export function sendCustomNotification(accessToken, payload) {
  return request("/api/notifications/send", accessToken, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function markNotificationRead(accessToken, notificationId) {
  return request(`/api/notifications/${encodeURIComponent(notificationId)}/read`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({}),
  });
}

export function runRenewalReminders(accessToken, daysAhead = 7, channel = "in_app") {
  return request("/api/notifications/renewal-reminders", accessToken, {
    method: "POST",
    body: JSON.stringify({ daysAhead, channel }),
  });
}

export function getReportSummary(accessToken, filters = {}) {
  return request(`/api/reports/summary${queryString(filters)}`, accessToken);
}

export function getMembershipReportData(accessToken, filters = {}) {
  return request(`/api/reports/memberships${queryString({ ...filters, format: "json" })}`, accessToken);
}

export function downloadMembershipReport(accessToken, filters = {}) {
  return request(
    `/api/reports/memberships${queryString(filters)}`,
    accessToken,
    { headers: { Accept: filters.format === "pdf" ? "application/pdf" : "application/octet-stream" } },
  );
}
