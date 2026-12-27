import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { findDueRenewals } from "../notifications/notification.service.js";
import { formatDateUtc, parseDateUtc, roundMoney } from "../plans/plan.service.js";

const VALID_MEMBERSHIP_STATUSES = new Set(["active", "expired", "suspended", "exited"]);
const VALID_FORMATS = new Set(["json", "pdf", "xlsx"]);

export function validateReportFilters(query = {}) {
  const errors = [];

  let status = null;
  if (query.status !== undefined && query.status !== "") {
    status = String(query.status).trim().toLowerCase();
    if (!VALID_MEMBERSHIP_STATUSES.has(status)) {
      errors.push("status must be one of: active, expired, suspended, exited.");
    }
  }

  let planCode = null;
  if (query.planCode !== undefined && query.planCode !== "") {
    planCode = String(query.planCode).trim().toLowerCase();
  }

  let from = null;
  if (query.from !== undefined && query.from !== "") {
    const parsedFrom = parseDateUtc(String(query.from));
    if (!parsedFrom) {
      errors.push("from must be a valid YYYY-MM-DD date.");
    } else {
      from = formatDateUtc(parsedFrom);
    }
  }

  let to = null;
  if (query.to !== undefined && query.to !== "") {
    const parsedTo = parseDateUtc(String(query.to));
    if (!parsedTo) {
      errors.push("to must be a valid YYYY-MM-DD date.");
    } else {
      to = formatDateUtc(parsedTo);
    }
  }

  if (from && to && from > to) {
    errors.push("from date cannot be later than to date.");
  }

  let dueWithinDays = 7;
  if (query.dueWithinDays !== undefined && query.dueWithinDays !== "") {
    dueWithinDays = Number(query.dueWithinDays);
    if (!Number.isInteger(dueWithinDays) || dueWithinDays < 1 || dueWithinDays > 90) {
      errors.push("dueWithinDays must be an integer between 1 and 90.");
    }
  }

  const rawFormat = query.format ? String(query.format).trim().toLowerCase() : "json";
  if (!VALID_FORMATS.has(rawFormat)) {
    errors.push("format must be one of: json, pdf, xlsx.");
  }

  if (errors.length > 0) {
    return { filters: null, errors };
  }

  return {
    filters: { status, planCode, from, to, dueWithinDays, format: rawFormat },
    errors: [],
  };
}

function dateOnly(isoLike) {
  if (!isoLike || typeof isoLike !== "string") return null;
  return isoLike.slice(0, 10);
}

export function buildMembershipReport({
  memberships = [],
  applications = [],
  payments = [],
  filters = {},
  referenceDate = new Date(),
}) {
  const { status, planCode, from, to, dueWithinDays = 7 } = filters;

  const filteredMemberships = memberships.filter((m) => {
    if (status && m.status !== status) return false;
    const code = m.plan?.code?.toLowerCase() || null;
    if (planCode && code !== planCode) return false;
    const createdDay = dateOnly(m.created_at) || m.start_date;
    if (from && createdDay && createdDay < from) return false;
    if (to && createdDay && createdDay > to) return false;
    return true;
  });

  const matchingMembershipIds = new Set(filteredMemberships.map((m) => m.id));
  const restrictByMembershipSet = Boolean(status || planCode);

  const filteredPayments = payments.filter((p) => {
    if (restrictByMembershipSet && !matchingMembershipIds.has(p.membership_id)) return false;
    const paidDay = dateOnly(p.paid_at) || dateOnly(p.created_at);
    if (from && paidDay && paidDay < from) return false;
    if (to && paidDay && paidDay > to) return false;
    return true;
  });

  const activeMembers = filteredMemberships.filter((m) => m.status === "active").length;
  const expiredMembers = filteredMemberships.filter((m) => m.status === "expired").length;
  const suspendedMembers = filteredMemberships.filter((m) => m.status === "suspended").length;
  const exitedMembers = filteredMemberships.filter((m) => m.status === "exited").length;

  const renewalsDue = findDueRenewals(filteredMemberships, {
    daysAhead: dueWithinDays,
    referenceDate,
  }).length;

  const thirtyDaysAgoDate = new Date(referenceDate.getTime());
  thirtyDaysAgoDate.setUTCDate(thirtyDaysAgoDate.getUTCDate() - 30);
  const newSince = from || formatDateUtc(thirtyDaysAgoDate);
  const newMembers = filteredMemberships.filter((m) => {
    const day = dateOnly(m.created_at) || m.start_date;
    return day && day >= newSince;
  }).length;

  const pendingApplications = applications.filter((a) => a.status === "pending").length;

  let totalFeesCollected = 0;
  let totalRefunded = 0;
  const currencyTotals = {};

  for (const payment of filteredPayments) {
    const amount = Number(payment.amount) || 0;
    const currency = payment.currency || "ETB";
    if (!currencyTotals[currency]) {
      currencyTotals[currency] = { collected: 0, refunded: 0, net: 0 };
    }
    if (payment.status === "completed") {
      totalFeesCollected += amount;
      currencyTotals[currency].collected += amount;
    } else if (payment.status === "refunded") {
      totalRefunded += amount;
      currencyTotals[currency].refunded += amount;
    }
  }

  for (const entry of Object.values(currencyTotals)) {
    entry.collected = roundMoney(entry.collected);
    entry.refunded = roundMoney(entry.refunded);
    entry.net = roundMoney(entry.collected - entry.refunded);
  }

  return {
    generatedAt: referenceDate.toISOString(),
    filters: {
      status: status || null,
      planCode: planCode || null,
      from: from || null,
      to: to || null,
      dueWithinDays,
    },
    summary: {
      totalMemberships: filteredMemberships.length,
      activeMembers,
      expiredMembers,
      suspendedMembers,
      exitedMembers,
      newMembers,
      renewalsDue,
      pendingApplications,
      totalFeesCollected: roundMoney(totalFeesCollected),
      totalRefunded: roundMoney(totalRefunded),
      netFeesCollected: roundMoney(totalFeesCollected - totalRefunded),
      currencyBreakdown: currencyTotals,
    },
    memberships: filteredMemberships,
    payments: filteredPayments,
  };
}

export async function generateMembershipReportPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks = [];

    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).fillColor("#0f172a").text("P6 Membership & Fee Report");
    doc.fontSize(9).fillColor("#475569").text(`Generated: ${report.generatedAt}`);

    const activeFilters = [
      report.filters.status ? `Status: ${report.filters.status}` : null,
      report.filters.planCode ? `Plan: ${report.filters.planCode}` : null,
      report.filters.from ? `From: ${report.filters.from}` : null,
      report.filters.to ? `To: ${report.filters.to}` : null,
      `Renewals due window: ${report.filters.dueWithinDays} days`,
    ].filter(Boolean);
    doc.text(`Filters: ${activeFilters.join(" | ")}`);
    doc.moveDown(1);

    doc.fontSize(13).fillColor("#1e3a8a").text("Summary KPIs");
    doc.moveDown(0.3);
    const s = report.summary;
    const kpiLines = [
      `Total Memberships: ${s.totalMemberships}`,
      `Active: ${s.activeMembers}   |   Expired: ${s.expiredMembers}   |   Suspended: ${s.suspendedMembers}   |   Exited: ${s.exitedMembers}`,
      `New Members: ${s.newMembers}   |   Renewals Due: ${s.renewalsDue}   |   Pending Applications: ${s.pendingApplications}`,
      `Fees Collected: ${s.totalFeesCollected.toFixed(2)}   |   Refunded: ${s.totalRefunded.toFixed(2)}   |   Net: ${s.netFeesCollected.toFixed(2)}`,
    ];
    doc.fontSize(10).fillColor("#1f2937");
    for (const line of kpiLines) {
      doc.text(line);
    }
    doc.moveDown(1);

    doc.fontSize(13).fillColor("#1e3a8a").text(`Memberships (${report.memberships.length})`);
    doc.moveDown(0.3);
    doc.fontSize(8.5).fillColor("#1f2937");

    if (report.memberships.length === 0) {
      doc.text("No memberships match the selected filters.");
    } else {
      for (const m of report.memberships) {
        const name = m.profile?.full_name || m.member_id;
        const plan = m.plan?.code || m.plan_id;
        doc.text(
          `${name}  |  Plan: ${plan}  |  Status: ${m.status}  |  Fee: ${Number(m.fee_amount).toFixed(2)} ${m.currency || "ETB"}  |  Due: ${m.renewal_due_date || "-"}`,
        );
      }
    }

    doc.moveDown(1);
    doc.fontSize(13).fillColor("#1e3a8a").text(`Payments (${report.payments.length})`);
    doc.moveDown(0.3);
    doc.fontSize(8.5).fillColor("#1f2937");

    if (report.payments.length === 0) {
      doc.text("No payments match the selected filters.");
    } else {
      for (const p of report.payments) {
        doc.text(
          `${p.transaction_ref}  |  ${p.provider}  |  ${p.status}  |  ${Number(p.amount).toFixed(2)} ${p.currency || "ETB"}  |  ${dateOnly(p.paid_at || p.created_at) || "-"}`,
        );
      }
    }

    doc.end();
  });
}

export async function generateMembershipReportExcel(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "P6 Member Management System";
  workbook.created = new Date(report.generatedAt);

  // Sheet 1: Summary
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { header: "Metric", key: "metric", width: 28 },
    { header: "Value", key: "value", width: 24 },
  ];
  summarySheet.getRow(1).font = { bold: true };
  summarySheet.addRows([
    { metric: "Generated At", value: report.generatedAt },
    { metric: "Status Filter", value: report.filters.status || "All" },
    { metric: "Plan Filter", value: report.filters.planCode || "All" },
    { metric: "From Date", value: report.filters.from || "Any" },
    { metric: "To Date", value: report.filters.to || "Any" },
    { metric: "Total Memberships", value: report.summary.totalMemberships },
    { metric: "Active Members", value: report.summary.activeMembers },
    { metric: "Expired Members", value: report.summary.expiredMembers },
    { metric: "Suspended Members", value: report.summary.suspendedMembers },
    { metric: "Exited Members", value: report.summary.exitedMembers },
    { metric: "New Members", value: report.summary.newMembers },
    { metric: "Renewals Due", value: report.summary.renewalsDue },
    { metric: "Pending Applications", value: report.summary.pendingApplications },
    { metric: "Total Fees Collected", value: report.summary.totalFeesCollected },
    { metric: "Total Refunded", value: report.summary.totalRefunded },
    { metric: "Net Fees Collected", value: report.summary.netFeesCollected },
  ]);

  // Sheet 2: Memberships
  const membershipsSheet = workbook.addWorksheet("Memberships");
  membershipsSheet.columns = [
    { header: "Membership ID", key: "id", width: 38 },
    { header: "Member Name", key: "memberName", width: 24 },
    { header: "Plan Code", key: "planCode", width: 16 },
    { header: "Status", key: "status", width: 14 },
    { header: "Fee Amount", key: "feeAmount", width: 14 },
    { header: "Currency", key: "currency", width: 10 },
    { header: "Start Date", key: "startDate", width: 14 },
    { header: "End Date", key: "endDate", width: 14 },
    { header: "Renewal Due", key: "renewalDue", width: 14 },
  ];
  membershipsSheet.getRow(1).font = { bold: true };
  for (const m of report.memberships) {
    membershipsSheet.addRow({
      id: m.id,
      memberName: m.profile?.full_name || m.member_id,
      planCode: m.plan?.code || m.plan_id,
      status: m.status,
      feeAmount: Number(m.fee_amount),
      currency: m.currency || "ETB",
      startDate: m.start_date || "",
      endDate: m.end_date || "",
      renewalDue: m.renewal_due_date || "",
    });
  }

  // Sheet 3: Payments
  const paymentsSheet = workbook.addWorksheet("Payments");
  paymentsSheet.columns = [
    { header: "Transaction Ref", key: "ref", width: 28 },
    { header: "Membership ID", key: "membershipId", width: 38 },
    { header: "Provider", key: "provider", width: 18 },
    { header: "Method", key: "method", width: 16 },
    { header: "Status", key: "status", width: 14 },
    { header: "Amount", key: "amount", width: 14 },
    { header: "Currency", key: "currency", width: 10 },
    { header: "Paid Date", key: "paidDate", width: 14 },
  ];
  paymentsSheet.getRow(1).font = { bold: true };
  for (const p of report.payments) {
    paymentsSheet.addRow({
      ref: p.transaction_ref,
      membershipId: p.membership_id,
      provider: p.provider,
      method: p.payment_method,
      status: p.status,
      amount: Number(p.amount),
      currency: p.currency || "ETB",
      paidDate: dateOnly(p.paid_at || p.created_at) || "",
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
