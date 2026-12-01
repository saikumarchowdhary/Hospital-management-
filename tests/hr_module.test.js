import assert from 'node:assert/strict';
import test from 'node:test';
import { startTestServer } from './helpers.js';

function futureIsoDate(daysAhead = 5) {
  const d = new Date(Date.now() + daysAhead * 86400000);
  return d.toISOString().slice(0, 10);
}

test('HR Self-Signup: auto-approve active login, validation, role enforcement, bot guard & rate limiting', async () => {
  const prevAuto = process.env.HR_SELF_SIGNUP_AUTO_APPROVE;
  const prevRateMax = process.env.HR_SIGNUP_RATE_LIMIT_MAX;
  process.env.HR_SELF_SIGNUP_AUTO_APPROVE = 'true';
  process.env.HR_SIGNUP_RATE_LIMIT_MAX = '12';

  const srv = await startTestServer();
  try {
    const hrClient = srv.createClient();
    const anon = srv.createClient();

    // 1. Validation checks
    const badEmail = await anon.post('/api/auth/hr-signup', {
      full_name: 'Jane HR',
      email: 'not-an-email',
      phone: '+1-555-8001',
      password: 'Password123',
      confirm_password: 'Password123',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(badEmail.status, 400);

    const shortPass = await anon.post('/api/auth/hr-signup', {
      full_name: 'Jane HR',
      email: 'jane.hr@careline.org',
      phone: '+1-555-8001',
      password: 'short',
      confirm_password: 'short',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(shortPass.status, 400);

    const mismatchPass = await anon.post('/api/auth/hr-signup', {
      full_name: 'Jane HR',
      email: 'jane.hr@careline.org',
      phone: '+1-555-8001',
      password: 'Password123',
      confirm_password: 'Password999',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(mismatchPass.status, 400);

    // 2. Bot protection: honeypot & instant submit
    const botHoneypot = await anon.post('/api/auth/hr-signup', {
      full_name: 'Bot User',
      email: 'bot@careline.org',
      phone: '+1-555-8002',
      password: 'Password123',
      confirm_password: 'Password123',
      website: 'https://spam.example.com',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(botHoneypot.status, 400);

    const botInstant = await anon.post('/api/auth/hr-signup', {
      full_name: 'Fast Bot',
      email: 'fastbot@careline.org',
      phone: '+1-555-8003',
      password: 'Password123',
      confirm_password: 'Password123',
      form_started_at: Date.now(),
    });
    assert.equal(botInstant.status, 400);

    // 3. Role escalation prevention from client
    const roleEscalation = await anon.post('/api/auth/hr-signup', {
      full_name: 'Sneaky Escalator',
      email: 'escalate@careline.org',
      phone: '+1-555-8004',
      password: 'Password123',
      confirm_password: 'Password123',
      role: 'admin',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(roleEscalation.status, 403);

    // 4. Successful HR self-signup (no OTP required, auto-login immediately)
    const created = await hrClient.post('/api/auth/hr-signup', {
      full_name: 'Elena Vance HR',
      email: 'elena.hr@careline.org',
      phone: '+1-555-8100',
      password: 'HrPassword123',
      confirm_password: 'HrPassword123',
      employee_id: 'HR-SELF-101',
      form_started_at: Date.now() - 2500,
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.user.role, 'hr');
    assert.equal(created.data.pendingApproval, false);
    assert.ok(created.data.accessToken, 'Expected immediate accessToken');

    const meRes = await hrClient.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.role, 'hr');

    // Verify hr_profiles row synced
    const hrProfile = srv.db.get('SELECT * FROM hr_profiles WHERE user_id = ?', [created.data.user.id]);
    assert.ok(hrProfile);
    assert.equal(hrProfile.status, 'active');

    // 5. Duplicate email check returns friendly 409
    const dupEmail = await anon.post('/api/auth/hr-signup', {
      full_name: 'Duplicate HR',
      email: 'elena.hr@careline.org',
      phone: '+1-555-8199',
      password: 'HrPassword123',
      confirm_password: 'HrPassword123',
      form_started_at: Date.now() - 2500,
    });
    assert.equal(dupEmail.status, 409);

    // 6. Later login with email + password succeeds
    const reLogin = srv.createClient();
    const loginRes = await reLogin.post('/api/auth/login', {
      identifier: 'elena.hr@careline.org',
      password: 'HrPassword123',
      expected_portal: 'hr',
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.data.user.role, 'hr');

    // 7. Rate limiter triggers 429 after max attempts
    let hit429 = false;
    for (let i = 0; i < 15; i += 1) {
      const r = await anon.post('/api/auth/hr-signup', {
        full_name: 'Rate Test',
        email: `rate${i}@careline.org`,
        phone: '+1-555-9000',
        password: 'bad',
        confirm_password: 'bad',
        form_started_at: Date.now() - 2000,
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Expected rate limiter to enforce 429 on /api/auth/hr-signup');
  } finally {
    if (prevAuto === undefined) delete process.env.HR_SELF_SIGNUP_AUTO_APPROVE;
    else process.env.HR_SELF_SIGNUP_AUTO_APPROVE = prevAuto;
    if (prevRateMax === undefined) delete process.env.HR_SIGNUP_RATE_LIMIT_MAX;
    else process.env.HR_SIGNUP_RATE_LIMIT_MAX = prevRateMax;
    await srv.close();
  }
});

test('HR Self-Signup with HR_SELF_SIGNUP_AUTO_APPROVE=false requires Admin approval before login', async () => {
  const prevAuto = process.env.HR_SELF_SIGNUP_AUTO_APPROVE;
  process.env.HR_SELF_SIGNUP_AUTO_APPROVE = 'false';

  const srv = await startTestServer();
  try {
    const pendingClient = srv.createClient();
    const adminClient = srv.createClient();

    const signup = await pendingClient.post('/api/auth/hr-signup', {
      full_name: 'Pending HR Specialist',
      email: 'pending.hr@careline.org',
      phone: '+1-555-8200',
      password: 'HrPassword123',
      confirm_password: 'HrPassword123',
      employee_id: 'HR-PEND-202',
      form_started_at: Date.now() - 2000,
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.data.pendingApproval, true);
    assert.equal(signup.data.status, 'pending');
    assert.equal(signup.data.accessToken, undefined);

    // Login blocked while pending
    const blockedLogin = await pendingClient.post('/api/auth/login', {
      identifier: 'pending.hr@careline.org',
      password: 'HrPassword123',
      expected_portal: 'hr',
    });
    assert.equal(blockedLogin.status, 403);

    // Admin sees pending HR approval in signup-requests
    const adminLogin = await adminClient.login('admin@demo.com', 'Admin@123');
    assert.equal(adminLogin.status, 200);

    const queueRes = await adminClient.get('/api/admin/signup-requests');
    assert.equal(queueRes.status, 200);
    assert.ok(queueRes.data.pendingHrCount >= 1);
    const hrReq = (queueRes.data.requests || []).find(
      (r) => r.email === 'pending.hr@careline.org' && r.requested_role === 'hr'
    );
    assert.ok(hrReq, 'Expected pending HR request in admin signup requests queue');

    // Admin approves HR request
    const approveRes = await adminClient.post(`/api/admin/signup-requests/${hrReq.id}/approve`, {});
    assert.equal(approveRes.status, 200);

    // Sync check on hr_profiles
    const hrProf = srv.db.get('SELECT * FROM hr_profiles WHERE user_id = ?', [hrReq.user_id]);
    assert.equal(hrProf.status, 'active');

    // Now HR can log in
    const activeLogin = await pendingClient.post('/api/auth/login', {
      identifier: 'pending.hr@careline.org',
      password: 'HrPassword123',
      expected_portal: 'hr',
    });
    assert.equal(activeLogin.status, 200);
    assert.equal(activeLogin.data.user.role, 'hr');
  } finally {
    if (prevAuto === undefined) delete process.env.HR_SELF_SIGNUP_AUTO_APPROVE;
    else process.env.HR_SELF_SIGNUP_AUTO_APPROVE = prevAuto;
    await srv.close();
  }
});

test('HR Strict Clinical, Appointment & Billing Isolation + Full HR Workforce Suite', async () => {
  const srv = await startTestServer();
  try {
    const hrClient = srv.createClient();
    const patientClient = srv.createClient();
    const adminClient = srv.createClient();

    await hrClient.login('hr@demo.com', 'Hr@123');
    await patientClient.login('patient@demo.com', 'Patient@123');
    await adminClient.login('admin@demo.com', 'Admin@123');

    // 1. Clinical, appointment & billing isolation: HR gets 403 everywhere
    const forbiddenEndpoints = [
      ['get', '/api/patients'],
      ['get', '/api/appointments'],
      ['post', '/api/appointments', { doctor_id: 1, appointment_date: futureIsoDate(5), appointment_time: '10:00' }],
      ['patch', '/api/appointments/1/status', { status: 'Cancelled' }],
      ['get', '/api/laboratory/orders'],
      ['get', '/api/radiology/orders'],
      ['get', '/api/billing/invoices'],
    ];
    for (const [method, url, body] of forbiddenEndpoints) {
      const res = body ? await hrClient[method](url, body) : await hrClient[method](url);
      assert.equal(res.status, 403, `Expected HR to receive 403 on ${method.toUpperCase()} ${url}, got ${res.status}`);
    }

    // 2. Non-clinical Doctor Availability endpoint works without patient data
    const docAvailRes = await hrClient.get('/api/hr/doctors-availability');
    assert.equal(docAvailRes.status, 200);
    assert.ok(Array.isArray(docAvailRes.data.doctors));
    assert.ok(docAvailRes.data.doctors.length >= 1);
    const sampleDoc = docAvailRes.data.doctors[0];
    assert.equal(sampleDoc.appointments, undefined);

    // 3. Departments CRUD & Staff Directory filtering + activate/deactivate
    const deptCreate = await hrClient.post('/api/hr/departments', {
      name: 'Workforce Wellness',
      description: 'Occupational health and staff support',
      is_active: true,
    });
    assert.equal(deptCreate.status, 201);
    const newDeptId = deptCreate.data.department.id;

    const deptList = await hrClient.get('/api/hr/departments');
    assert.equal(deptList.status, 200);
    assert.ok(deptList.data.departments.some((d) => d.id === newDeptId));

    const staffFiltered = await hrClient.get('/api/hr/employees?role=doctor');
    assert.equal(staffFiltered.status, 200);
    assert.ok(staffFiltered.data.employees.length >= 1);
    assert.ok(staffFiltered.data.employees.every((e) => e.role === 'doctor'));

    const allEmps = (await hrClient.get('/api/hr/employees')).data.employees;
    const doctorEmp = allEmps.find((e) => e.role === 'doctor');
    const nurseEmp = allEmps.find((e) => e.role !== 'doctor');
    assert.ok(doctorEmp && nurseEmp);

    const deactRes = await hrClient.post(`/api/hr/employees/${nurseEmp.id}/deactivate`, {});
    assert.equal(deactRes.status, 200);
    const actRes = await hrClient.post(`/api/hr/employees/${nurseEmp.id}/activate`, {});
    assert.equal(actRes.status, 200);

    // 4. Document Upload & Download
    const docForm = new FormData();
    docForm.append('title', 'Medical License PDF');
    docForm.append('doc_type', 'License');
    docForm.append('document', new Blob(['%PDF-1.4 fake pdf content'], { type: 'application/pdf' }), 'license.pdf');
    const docUpload = await hrClient.post(`/api/hr/employees/${doctorEmp.id}/documents`, docForm);
    assert.equal(docUpload.status, 201);
    const docId = docUpload.data.document.id;

    const docDownload = await hrClient.get(`/api/hr/documents/${docId}/download`);
    assert.equal(docDownload.status, 200);

    // 5. Attendance recording & manual correction audit guard (reason required)
    const attDate = new Date().toISOString().slice(0, 10);
    const attMonth = attDate.slice(0, 7);
    const attCreate = await hrClient.post('/api/hr/attendance', {
      employee_id: nurseEmp.id,
      attendance_date: attDate,
      status: 'Late',
      check_in: '09:30',
      check_out: '17:30',
    });
    assert.equal(attCreate.status, 201);
    const attId = attCreate.data.attendance.id;

    const missingReasonPatch = await hrClient.patch(`/api/hr/attendance/${attId}`, {
      status: 'Present',
      check_in: '09:00',
    });
    assert.equal(missingReasonPatch.status, 400);

    const validPatch = await hrClient.patch(`/api/hr/attendance/${attId}`, {
      status: 'Present',
      check_in: '09:00',
      reason: 'Badge reader delay verified by supervisor',
    });
    assert.equal(validPatch.status, 200);
    assert.equal(validPatch.data.attendance.correction_reason, 'Badge reader delay verified by supervisor');

    const attList = await hrClient.get(`/api/hr/attendance?month=${attMonth}`);
    assert.equal(attList.status, 200);
    assert.ok(Array.isArray(attList.data.monthlySummary));

    // 6. Leave Request + Balances + Approving Doctor Leave Blocks Appointment Slots & Rejects Bookings
    const leaveDate = futureIsoDate(7);
    const docLeaveReq = await hrClient.post('/api/hr/leaves', {
      employee_id: doctorEmp.id,
      leave_type: 'Casual',
      start_date: leaveDate,
      end_date: leaveDate,
      reason: 'Medical conference attendance',
    });
    assert.equal(docLeaveReq.status, 201);
    const leaveId = docLeaveReq.data.leave.id;

    const leaveApprove = await hrClient.patch(`/api/hr/leaves/${leaveId}`, { status: 'Approved' });
    assert.equal(leaveApprove.status, 200);

    const docProfile = srv.db.get('SELECT id FROM doctor_profiles WHERE user_id = ?', [doctorEmp.user_id]);
    assert.ok(docProfile);

    // Patient booking on that approved leave date must fail with 409
    const blockedBooking = await patientClient.post('/api/appointments', {
      doctor_id: docProfile.id,
      appointment_date: leaveDate,
      appointment_time: '10:00',
      reason: 'Routine follow up consultation',
    });
    assert.equal(blockedBooking.status, 409);

    // 7. Shifts Creation, Overlap Prevention (409), and Swap
    const shiftDate = futureIsoDate(10);
    const shiftA = await hrClient.post('/api/hr/shifts', {
      employee_id: nurseEmp.id,
      shift_date: shiftDate,
      start_time: '08:00',
      end_time: '16:00',
      shift_name: 'Morning Ward Shift',
    });
    assert.equal(shiftA.status, 201);

    const overlapShift = await hrClient.post('/api/hr/shifts', {
      employee_id: nurseEmp.id,
      shift_date: shiftDate,
      start_time: '12:00',
      end_time: '20:00',
      shift_name: 'Overlapping Shift',
    });
    assert.equal(overlapShift.status, 409);

    const shiftB = await hrClient.post('/api/hr/shifts', {
      employee_id: doctorEmp.id,
      shift_date: shiftDate,
      start_time: '16:00',
      end_time: '22:00',
      shift_name: 'Evening On-Call',
    });
    assert.equal(shiftB.status, 201);

    const swapRes = await hrClient.post('/api/hr/shifts/swap', {
      shift_a_id: shiftA.data.shift.id,
      shift_b_id: shiftB.data.shift.id,
    });
    assert.equal(swapRes.status, 200);
    assert.equal(swapRes.data.swapped, true);

    // 8. Payroll Structure, Monthly Payroll Run & Payslip Retrieval
    const structRes = await hrClient.put(`/api/hr/payroll/structures/${nurseEmp.id}`, {
      basic_salary: 6000,
      hra_allowance: 1200,
      medical_allowance: 400,
      transport_allowance: 200,
      tax_rate: 10,
      other_deductions: 100,
    });
    assert.equal(structRes.status, 200);

    const payPeriod = '2026-12';
    const payRun = await hrClient.post('/api/hr/payroll/run', { pay_period: payPeriod });
    assert.equal(payRun.status, 201);

    const payrollList = await hrClient.get(`/api/hr/payroll?pay_period=${payPeriod}`);
    assert.equal(payrollList.status, 200);
    const nursePayroll = payrollList.data.payroll.find((p) => p.employee_id === nurseEmp.id);
    assert.ok(nursePayroll);
    assert.equal(Number(nursePayroll.gross_salary), 7800);
    assert.equal(Number(nursePayroll.net_salary), 6920);

    const payslipRes = await hrClient.get(`/api/hr/payroll/${nursePayroll.id}/payslip`);
    assert.equal(payslipRes.status, 200);
    assert.equal(payslipRes.data.payslip.payslip_ref, `PS-${payPeriod}-${nurseEmp.id}`);

    // 9. HR Announcements, Reports & Audit Logs
    const annRes = await hrClient.post('/api/hr/announcements', {
      title: 'Annual Benefits Enrollment Open',
      body: 'Please submit updated dependent forms before the end of the month.',
      priority: 'High',
    });
    assert.equal(annRes.status, 201);

    const repRes = await hrClient.get('/api/hr/reports');
    assert.equal(repRes.status, 200);
    assert.ok(repRes.data.headcountSummary);
    assert.ok(Array.isArray(repRes.data.payrollSummary));

    const auditRes = await hrClient.get('/api/hr/audit-logs');
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.logs.some((l) => l.action === 'hr.attendance_corrected'));
    assert.ok(auditRes.data.logs.some((l) => l.action === 'hr.announcement_published'));
  } finally {
    await srv.close();
  }
});
