const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

async function request(path, accessToken, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error || `Request failed (${response.status})`);
  }
  return body;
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

