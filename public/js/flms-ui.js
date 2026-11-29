const $ = (id) => document.getElementById(id);
const toast = (msg) => {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = "none"; }, 3200);
};
const fmtInr = (v) => "₹" + Number(v || 0).toLocaleString("en-IN");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderProfile() {
  const p = window.flmsAppState.profile;
  if (!p) return;
  $("profileDetails").innerHTML = `
    <div><strong>Name</strong><br>${esc(p.name)}</div>
    <div><strong>Employee ID</strong><br>${esc(p.employeeId)}</div>
    <div><strong>Email</strong><br>${esc(p.email)}</div>
    <div><strong>Role &amp; Designation</strong><br>${esc(p.role)} · ${esc(p.designation)}</div>
    <div><strong>Branch</strong><br>${esc(p.branchName)}</div>
    <div><strong>Reporting Manager</strong><br>${esc(p.reportsTo)}</div>
  `;
}

export function filteredLeads() {
  const q = ($("leadSearch")?.value || "").trim().toLowerCase();
  const st = $("leadStatusFilter")?.value || "ALL";
  return window.flmsAppState.leads.filter(l => {
    const stOk = st === "ALL" || l.status === st;
    const qOk = !q || (l.customerName || "").toLowerCase().includes(q) || (l.leadNumber || "").toLowerCase().includes(q) || (l.mobile || "").toLowerCase().includes(q);
    return stOk && qOk;
  });
}

export function renderLeads() {
  const rows = filteredLeads();
  const leads = window.flmsAppState.leads;
  const myCount = leads.length;
  const pendingCount = leads.filter(l => l.status === "DOCUMENTS" || l.status === "UNDERWRITING").length;
  const approvedCount = leads.filter(l => l.status === "APPROVED" || l.status === "DISBURSED").length;
  const disbursedVol = leads.filter(l => l.status === "DISBURSED").reduce((s, l) => s + Number(l.disbursedAmount || l.loanAmount || 0), 0);

  if ($("kpiMyLeads")) $("kpiMyLeads").textContent = myCount;
  if ($("kpiPending")) $("kpiPending").textContent = pendingCount;
  if ($("kpiApproved")) $("kpiApproved").textContent = approvedCount;
  if ($("kpiVolume")) $("kpiVolume").textContent = fmtInr(disbursedVol);

  const tbody = $("leadsTableBody");
  if (tbody) {
    tbody.innerHTML = rows.map(l => `
      <tr>
        <td><strong>${esc(l.leadNumber)}</strong></td>
        <td>${esc(l.customerName)}<br><small style="color:var(--text-muted)">${esc(l.mobile)}</small></td>
        <td>${esc(l.product)}<br><strong>${fmtInr(l.loanAmount)}</strong></td>
        <td>${esc(l.branchName)}<br><small style="color:var(--text-muted)">${esc(l.area)}</small></td>
        <td><span class="badge ${esc(l.status)}">${esc(l.status)}</span></td>
        <td>
          <button class="btn btn-primary btn-sm" onclick="alert('Lead: ${esc(l.leadNumber)} · Status: ${esc(l.status)}')">View</button>
        </td>
      </tr>
    `).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:20px;">No leads found. Create your first lead above!</td></tr>`;
  }
}

if ($("leadSearch")) $("leadSearch").addEventListener("input", renderLeads);
if ($("leadStatusFilter")) $("leadStatusFilter").addEventListener("change", renderLeads);

// New Lead Modal events
if ($("btnNewLead")) $("btnNewLead").addEventListener("click", () => { $("newLeadBackdrop").classList.add("open"); });
if ($("btnCloseLeadModal")) $("btnCloseLeadModal").addEventListener("click", () => { $("newLeadBackdrop").classList.remove("open"); });
if ($("btnCancelLeadModal")) $("btnCancelLeadModal").addEventListener("click", () => { $("newLeadBackdrop").classList.remove("open"); });

if ($("btnSubmitNewLead")) {
  $("btnSubmitNewLead").addEventListener("click", async () => {
    const customerName = $("newCustName").value.trim();
    const mobile = $("newMobile").value.trim();
    const loanAmount = Number($("newLoanAmt").value || 0);
    const product = $("newProduct").value;
    const branchName = $("newBranchName").value.trim();
    const area = $("newArea").value.trim();
    const addressLine = $("newAddress").value.trim();

    if (!customerName || !mobile) return toast("Please enter customer name and mobile.");

    try {
      const { db, user, profile } = window.flmsAppState;
      const leadId = "lead_" + Date.now();
      const leadNumber = "FLMS-" + Math.floor(100000 + Math.random() * 900000);
      const newLead = {
        leadNumber,
        ownerId: user.uid,
        ownerName: profile.name,
        branchId: profile.branchId || "br_mumbai_west",
        branchName,
        area,
        customerName,
        mobile,
        entityType: "Proprietorship",
        premisesType: "Rented",
        businessLocation: "Metro",
        addressLine: addressLine || "Mumbai",
        pinCode: "400093",
        city: "Mumbai",
        state: "Maharashtra",
        district: "Mumbai",
        productType: "Secured",
        productCategory: "MSME",
        product,
        productCode: "BL",
        purpose: "Working Capital",
        subPurpose: "Business Expansion",
        loanAmount,
        status: "NEW",
        kycConsentGiven: true,
        syncStatus: "SYNCED",
        createdAt: window.FirebaseServerTimestamp || window.location && window.flmsAppState.db ? window.flmsAppState.db.app ? window.flmsAppState.db ? window.flmsAppState.db._databaseId ? null : null : null : null : null
      };
      
      // Use Firestore setDoc with serverTimestamp
      const { serverTimestamp } = await import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js");
      newLead.createdAt = serverTimestamp();
      newLead.updatedAt = serverTimestamp();

      const { doc, setDoc } = await import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js");
      await setDoc(doc(db, "leads", leadId), newLead);

      $("newLeadBackdrop").classList.remove("open");
      toast(`Lead ${leadNumber} created successfully!`);
    } catch (e) {
      toast("Error creating lead: " + e.message);
    }
  });
}

// Calculators
if ($("btnComputeEmi")) {
  $("btnComputeEmi").addEventListener("click", () => {
    const p = Number($("calcLoanAmt").value || 0);
    const r = Number($("calcRate").value || 0) / 12 / 100;
    const n = Number($("calcTenure").value || 0);
    if (p <= 0 || r <= 0 || n <= 0) return $("calcEmiResult").textContent = "Enter valid inputs";
    const emi = (p * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
    $("calcEmiResult").textContent = `Monthly EMI: ${fmtInr(Math.round(emi))}`;
  });
}

if ($("btnComputeFoir")) {
  $("btnComputeFoir").addEventListener("click", () => {
    const inc = Number($("calcIncome").value || 0);
    const ob = Number($("calcObligations").value || 0);
    const foir = Number($("calcFoir").value || 50) / 100;
    const maxEmi = (inc * foir) - ob;
    $("calcFoirResult").textContent = maxEmi > 0 ? `Max Eligible EMI: ${fmtInr(Math.round(maxEmi))}` : "Exceeds FOIR limit";
  });
}

// Attendance
if ($("btnToggleAttendance")) {
  $("btnToggleAttendance").addEventListener("click", async () => {
    const { user, profile, db } = window.flmsAppState;
    if (!user) return;
    const todayKey = new Date().toISOString().slice(0, 10);
    const attId = `${user.uid}_${todayKey}`;
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = await import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js");
    const attRef = doc(db, "attendance", attId);
    const snap = await getDoc(attRef).catch(() => null);
    try {
      if (!snap || !snap.exists() || snap.data().status === "CHECKED_OUT") {
        await setDoc(attRef, {
          userId: user.uid,
          employeeName: profile.name,
          branchId: profile.branchId,
          branchName: profile.branchName,
          dateKey: todayKey,
          status: "CHECKED_IN",
          checkInAt: serverTimestamp(),
          checkInLat: 19.1136,
          checkInLng: 72.8697,
          visitCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        toast("Successfully checked in for shift!");
      } else {
        await updateDoc(attRef, {
          status: "CHECKED_OUT",
          checkOutAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        toast("Successfully checked out for shift!");
      }
    } catch (e) {
      toast("Attendance update failed: " + e.message);
    }
  });
}

export function renderAttendance() {
  const attendance = window.flmsAppState.attendance;
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayAtt = attendance.find(a => a.dateKey === todayKey);
  const isCheckedIn = todayAtt && todayAtt.status === "CHECKED_IN";
  
  const btn = $("btnToggleAttendance");
  if (btn) {
    btn.textContent = isCheckedIn ? "Check Out of Shift" : "Check In for Shift";
    btn.className = isCheckedIn ? "btn btn-danger" : "btn btn-success";
  }
  const statusText = $("attStatusText");
  if (statusText) {
    statusText.textContent = isCheckedIn ? `Checked in today (${todayKey}) at ${todayAtt.branchName}` : `Not checked in for today (${todayKey})`;
  }

  const tbody = $("attendanceTableBody");
  if (tbody) {
    tbody.innerHTML = attendance.map(a => `
      <tr>
        <td>${esc(a.dateKey)}</td>
        <td>${esc(a.branchName)}</td>
        <td><span class="badge ${esc(a.status)}">${esc(a.status)}</span></td>
        <td>${Number(a.checkInLat || 0).toFixed(4)}, ${Number(a.checkInLng || 0).toFixed(4)}</td>
      </tr>
    `).join("") || `<tr><td colspan="4" style="color:var(--text-muted);text-align:center;">No shift attendance records found.</td></tr>`;
  }
}
