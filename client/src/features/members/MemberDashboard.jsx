import { useCallback, useEffect, useState } from "react";
import {
  createPayment,
  getMemberCard,
  getMemberCardSvg,
  getMemberships,
  getNotifications,
  getPayments,
  markNotificationRead,
} from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.jsx";
import MemberRegistrationForm from "./MemberRegistrationForm.jsx";

const tabs = ["Applications", "Memberships", "Payments", "Member card", "Notifications"];

function showDate(value) {
  return value ? new Date(value).toLocaleDateString() : "—";
}

export default function MemberDashboard() {
  const { profile, session } = useAuth();
  const [tab, setTab] = useState(tabs[0]);
  const [memberships, setMemberships] = useState([]);
  const [payments, setPayments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState("chapa_sandbox");
  const [paymentMethod, setPaymentMethod] = useState("mobile_money");
  const [simulateOutcome, setSimulateOutcome] = useState("completed");

  const token = session.access_token;
  const unreadCount = notifications.filter((item) => item.status !== "read").length;

  const loadMemberData = useCallback(async () => {
    setLoading(true);
    setError("");
    const [mRes, pRes, nRes] = await Promise.allSettled([
      getMemberships(token),
      getPayments(token),
      getNotifications(token),
    ]);
    const errors = [];
    if (mRes.status === "fulfilled") setMemberships(mRes.value);
    else errors.push(`Memberships: ${mRes.reason.message}`);

    if (pRes.status === "fulfilled") setPayments(pRes.value);
    else errors.push(`Payments: ${pRes.reason.message}`);

    if (nRes.status === "fulfilled") setNotifications(nRes.value);
    else errors.push(`Notifications: ${nRes.reason.message}`);

    if (errors.length > 0) {
      setError(errors.join(" | "));
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void loadMemberData();
  }, [loadMemberData]);

  async function handlePay(membership) {
    setWorkingId(membership.id);
    setError("");
    setMessage("");
    try {
      const result = await createPayment(token, {
        membershipId: membership.id,
        provider,
        paymentMethod,
        simulateOutcome,
        idempotencyKey: `ui-${membership.id}-${Date.now()}`,
      });
      setMessage(
        `Sandbox payment (${result.payment.status}) recorded via ${result.payment.provider}: ${result.payment.transaction_ref}`,
      );
      await loadMemberData();
    } catch (paymentError) {
      setError(paymentError.message);
    } finally {
      setWorkingId("");
    }
  }

  async function handleLoadCard() {
    setWorkingId("card");
    setError("");
    try {
      setCard(await getMemberCard(token, profile.id));
    } catch (cardError) {
      setError(cardError.message);
    } finally {
      setWorkingId("");
    }
  }

  async function handleDownloadSvg() {
    setError("");
    try {
      const blob = await getMemberCardSvg(token, profile.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${card?.cardNumber || "member-card"}-qr.svg`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError.message);
    }
  }

  async function handleMarkRead(notificationId) {
    setWorkingId(notificationId);
    setError("");
    try {
      await markNotificationRead(token, notificationId);
      await loadMemberData();
    } catch (notificationError) {
      setError(notificationError.message);
    } finally {
      setWorkingId("");
    }
  }

  return (
    <div>
      <div className="section-heading">
        <div>
          <h2>Member portal</h2>
          <p>Manage your gym application, membership, sandbox payments, digital card, and notices.</p>
        </div>
        <button
          className="button secondary"
          disabled={loading}
          onClick={loadMemberData}
          type="button"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <nav className="tabs" aria-label="Member portal sections">
        {tabs.map((item) => (
          <button
            aria-current={tab === item ? "page" : undefined}
            className={`tab ${tab === item ? "active" : ""}`}
            key={item}
            onClick={() => {
              setTab(item);
              setError("");
              setMessage("");
            }}
            type="button"
          >
            {item}
            {item === "Notifications" && unreadCount > 0 && (
              <span className="badge-count">{unreadCount}</span>
            )}
          </button>
        ))}
      </nav>

      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="success" role="status">{message}</p>}

      {tab === "Applications" && <MemberRegistrationForm />}

      {tab === "Memberships" && (
        <section>
          <h3>Your memberships</h3>
          {memberships.length === 0 ? (
            <p>An approved application will appear here as a membership.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Fee</th>
                    <th>Start</th>
                    <th>Valid until</th>
                    <th>Renewal due</th>
                    <th>Grace until</th>
                  </tr>
                </thead>
                <tbody>
                  {memberships.map((membership) => (
                    <tr key={membership.id}>
                      <td>{membership.plan?.name || membership.plan?.code || "Membership"}</td>
                      <td><span className="status">{membership.status}</span></td>
                      <td>{membership.fee_amount} {membership.currency}</td>
                      <td>{showDate(membership.start_date)}</td>
                      <td>{showDate(membership.end_date)}</td>
                      <td>{showDate(membership.renewal_due_date)}</td>
                      <td>{showDate(membership.grace_until)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === "Payments" && (
        <section>
          <h3>Membership fee payments</h3>
          <p className="notice">Sandbox only: payment records use test/mock providers and never move real money.</p>
          <div className="filter-row">
            <label>
              Provider
              <select onChange={(event) => setProvider(event.target.value)} value={provider}>
                <option value="chapa_sandbox">Chapa (sandbox)</option>
                <option value="telebirr_sandbox">telebirr (sandbox)</option>
                <option value="stripe_test">Stripe (test mode)</option>
                <option value="mock">Mock provider</option>
              </select>
            </label>
            <label>
              Method
              <select onChange={(event) => setPaymentMethod(event.target.value)} value={paymentMethod}>
                <option value="mobile_money">Mobile money</option>
                <option value="card">Card</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash</option>
              </select>
            </label>
            <label>
              Simulate outcome
              <select onChange={(event) => setSimulateOutcome(event.target.value)} value={simulateOutcome}>
                <option value="completed">Completed</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
              </select>
            </label>
          </div>
          {memberships.filter((item) => ["active", "expired"].includes(item.status)).map((membership) => (
            <div className="action-row record-card" key={membership.id}>
              <span>
                <strong>{membership.plan?.name || "Membership"}</strong> · {membership.fee_amount} {membership.currency}
              </span>
              <button
                className="button"
                disabled={workingId === membership.id}
                onClick={() => handlePay(membership)}
                type="button"
              >
                {workingId === membership.id ? "Recording…" : "Pay (sandbox)"}
              </button>
            </div>
          ))}
          {memberships.length === 0 && <p>There is no approved membership to pay for yet.</p>}
          <h4>Payment history</h4>
          {payments.length === 0 ? <p>No payments recorded.</p> : (
            <ul className="application-list">
              {payments.map((payment) => (
                <li key={payment.id}>
                  <div>
                    <strong>{payment.amount} {payment.currency} · {payment.provider}</strong>
                    <p className="notice">{payment.transaction_ref} · {payment.payment_method}</p>
                  </div>
                  <div className="meta-col">
                    <span className="status">{payment.status}</span>
                    <time dateTime={payment.created_at}>{showDate(payment.created_at)}</time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "Member card" && (
        <section>
          <h3>Digital member card</h3>
          <p>Your digital ID card with QR code becomes available after staff approves your membership.</p>
          <div className="inline-form">
            <button className="button" disabled={workingId === "card"} onClick={handleLoadCard} type="button">
              {workingId === "card" ? "Loading card…" : "Load my card"}
            </button>
            {card && (
              <button className="button secondary" onClick={handleDownloadSvg} type="button">
                Download QR (SVG)
              </button>
            )}
          </div>
          {card && (
            <article className="member-card">
              <p className="eyebrow">Gym membership card</p>
              <h4>{card.fullName || profile.full_name}</h4>
              <p>{card.planName || card.planCode || "Member"}</p>
              <p><strong>{card.cardNumber}</strong></p>
              <p>Status: <span className="status">{card.membershipStatus}</span></p>
              <p>Expires: {showDate(card.expiresOn)}</p>
              <img alt="Membership QR code" className="qr-code" src={card.qrDataUrl} />
            </article>
          )}
        </section>
      )}

      {tab === "Notifications" && (
        <section>
          <h3>Your notifications</h3>
          {notifications.length === 0 ? <p>No notifications yet.</p> : (
            <ul className="application-list">
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <div>
                    <strong>{notification.title}</strong>
                    <p>{notification.message}</p>
                    <small>{showDate(notification.created_at)} · {notification.channel} · {notification.event_type}</small>
                  </div>
                  <div className="meta-col">
                    <span className="status">{notification.status}</span>
                    {notification.status !== "read" && (
                      <button
                        className="button secondary"
                        disabled={workingId === notification.id}
                        onClick={() => handleMarkRead(notification.id)}
                        type="button"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
