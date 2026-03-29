  import React, { useEffect, useState } from "react";
  import axios from "axios";
  import "./App.css";
  import "./Dashboard.css";

  function Dashboard({ role, username, onLogout }) {
    const [tenants, setTenants] = useState([]);
    const [selectedTenant, setSelectedTenant] = useState("all");
    const [devices, setDevices] = useState([]);
    const [filterStatus, setFilterStatus] = useState("all");
    const [showAddTenant, setShowAddTenant] = useState(false);
    const [newTenant, setNewTenant] = useState({ name: "", client_id: "", secret: "" });
    const [addTenantMessage, setAddTenantMessage] = useState("");
    const [selectedApproved, setSelectedApproved] = useState([]);
    const [approveMessage, setApproveMessage] = useState("");
    const [showLogsModal, setShowLogsModal] = useState(false);
    const [logs, setLogs] = useState([]);
    const [logFilter, setLogFilter] = useState("all");
    const [showAddUserModal, setShowAddUserModal] = useState(false);
    const [newUser, setNewUser] = useState({ username: "", password: "", role: "user" });
    const [addUserMessage, setAddUserMessage] = useState("");
    const [showDeleteUserModal, setShowDeleteUserModal] = useState(false);
    const [users, setUsers] = useState([]);
    const [selectedUser, setSelectedUser] = useState("");
    const [deleteUserMessage, setDeleteUserMessage] = useState("");
    const [showDeleteTenantModal, setShowDeleteTenantModal] = useState(false);
    const [selectedTenantToDelete, setSelectedTenantToDelete] = useState("");
    const [deleteTenantMessage, setDeleteTenantMessage] = useState("");
    const [loading, setLoading] = useState(false);
    const [tenantNote, setTenantNote] = useState("");
    const [noteSavedMsg, setNoteSavedMsg] = useState("");
    const [showMissingModal, setShowMissingModal] = useState(false);
    const [missingAllTenants, setMissingAllTenants] = useState([]);
    const [showMissingPrompt, setShowMissingPrompt] = useState(false);
    const [pendingSaveConfirmed, setPendingSaveConfirmed] = useState([]);
    const [missingList, setMissingList] = useState([]);
    const displayUser = username || localStorage.getItem("username") || "Unknown";
    const displayRole = role || localStorage.getItem("role") || "";
    // --- OFFLINE approved monitoring ---
    const [offlineApproved, setOfflineApproved] = useState([]);
    const [showOfflineModal, setShowOfflineModal] = useState(false);
    // track previous set so we can detect *newly* offline
    const prevOfflineRef = React.useRef(new Set());
    const [offlineApprovedCount, setOfflineApprovedCount] = useState(0);
    // skip opening the modal on the very first poll (establish a baseline first)
    const firstOfflinePollDone = React.useRef(false);
    const [showChangePwd, setShowChangePwd] = useState(false);
    const [pwdForm, setPwdForm] = useState({ current: "", next: "", confirm: "" });
    const [pwdMessage, setPwdMessage] = useState("");
    const currentUser = username || localStorage.getItem("username") || "Unknown";
    //const API_BASE = process.env.REACT_APP_API_BASE || "http://localhost:5000";
    // --- Email / templates / tenant settings ---
    const API_BASE = process.env.REACT_APP_API_BASE || "http://localhost:5000";
    const API = `${API_BASE}/api`;
  
  
    const [templates, setTemplates] = useState([]);
    const [showTemplatesModal, setShowTemplatesModal] = useState(false);

    const [showTenantSettings, setShowTenantSettings] = useState(false);
    const [tenantSettings, setTenantSettings] = useState({
      name: "",
      contacts: [],
      monitoring_mode: "manual",
      auto_contacts: [],
      default_template_offline_id: "tmpl_off_default",
      default_template_online_id: "tmpl_on_default",
    });

    // Offline selection (batch per single tenant)
    const [selectedTenantForEmail, setSelectedTenantForEmail] = useState("");
    const [selectedOfflineForEmail, setSelectedOfflineForEmail] = useState([]); // [{name, tenant_id, status, offline_since}]
    const [showComposeOfflineModal, setShowComposeOfflineModal] = useState(false);
    const [compose, setCompose] = useState({
      recipients: [],        // chosen subset of tenant contacts
      template_id: "tmpl_off_default",
    });

    const [showRecoveredModal, setShowRecoveredModal] = useState(false);
    const [recovered, setRecovered] = useState([]);

    const openRecovered = async () => {
      const r = await axios.get(`${API}/recovered`);
      if (r.data?.success) setRecovered(r.data.items || []);
      setShowRecoveredModal(true);
    };
    const deleteRecovered = async (id) => {
      await axios.post(`${API}/recovered/delete`, { id });
      await openRecovered();
    };

    const [templatesFilter, setTemplatesFilter] = useState("all");


    // κάτω από:
    // const [showTemplatesModal, setShowTemplatesModal] = useState(false);
    const [showTmplEditor, setShowTmplEditor] = useState(false);
    const [tmplForm, setTmplForm] = useState({
      id: null,
      type: "offline",   // "offline" | "online"
      name: "",
      subject: "",
      body: "",
    });






  // Self-contained logout that also uses the parent onLogout if provided
  const doLogout = React.useCallback(() => {
    try {
      // Optional: tell backend we logged out so it appears in logs
      const u = localStorage.getItem("username") || username || "unknown";
      const blob = new Blob([JSON.stringify({ user: u })], { type: "application/json" });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`${API}/logout`, blob);
      }
    } catch {}

    // Clear client-side auth
    try {
      localStorage.removeItem("username");
      localStorage.removeItem("role");
      sessionStorage.clear();
    } catch {}

    // Prefer parent handler if available; otherwise fall back to a hard redirect
    if (typeof onLogout === "function") {
      onLogout();
    } else {
      window.location.href = "/"; // adjust if your login route is different
    }
  }, [onLogout, username, API]);

  const checkPasswordPolicy = (pw) => {
    const issues = [];
    if (pw.length < 8 || pw.length > 16) issues.push("8–16 characters");
    if (/\s/.test(pw)) issues.push("no spaces");
    if ((pw.match(/[A-Z]/g) || []).length < 1) issues.push("≥1 uppercase");
    if ((pw.match(/[a-z]/g) || []).length < 2) issues.push("≥2 lowercase");
    if ((pw.match(/\d/g)   || []).length < 2) issues.push("≥2 numbers");
    if ((pw.match(/[^\w\s]/g) || []).length < 1) issues.push("≥1 symbol");
    return { ok: issues.length === 0, issues };
  };


  const handleChangePassword = async () => {
    setPwdMessage("");

    if (!pwdForm.current || !pwdForm.next || !pwdForm.confirm) {
      setPwdMessage("Please fill in all fields.");
      return;
    }
    if (pwdForm.next !== pwdForm.confirm) {
      setPwdMessage("New password and confirmation do not match.");
      return;
    }

    const policy = checkPasswordPolicy(pwdForm.next);
    if (!policy.ok) {
      setPwdMessage(`Password must have: ${policy.issues.join(", ")}.`);
      return;
    }

    try {
      const res = await axios.post(`${API}/change-password`, {
        username: currentUser,
        old_password: pwdForm.current,
        new_password: pwdForm.next,
      });
      if (res.data?.success) {
        setPwdMessage("Password changed successfully. You’ll be logged out…");
        setTimeout(() => {
          setShowChangePwd(false);
          setPwdForm({ current: "", next: "", confirm: "" });
          doLogout();
        }, 1200);
      } else {
        setPwdMessage(res.data?.message || "Failed to change password.");
      }
    } catch {
      setPwdMessage("Server error. Please try again.");
    }
  };

  const fetchTenants = React.useCallback(async () => {
    try {
      const res = await axios.get(`${API}/tenants`);
      if (Array.isArray(res.data)) {
        setTenants(res.data);
      } else {
        console.error("Expected tenants array but got:", res.data);
        setTenants([]);
      }
    } catch (err) {
      console.error("Failed to fetch tenants:", err);
      setTenants([]);
    }
  }, [API]);

  const fetchNoteForTenant = React.useCallback(async (tenantName) => {
      try {
        const res = await axios.get(`${API}/notes`);
        if (res.data && res.data[tenantName]) {
          setTenantNote(res.data[tenantName]);
        } else {
          setTenantNote("");
        }
      } catch (err) {
        console.error("Failed to fetch notes", err);
        setTenantNote("");
      }
    }, [API]);

    useEffect(() => {
      fetchTenants();
    }, [fetchTenants]);

    useEffect(() => {
      if (selectedTenant !== "all") {
        fetchNoteForTenant(selectedTenant);
      } else {
        setTenantNote("");
      }
    }, [selectedTenant, fetchNoteForTenant]);


    // 1) Logout when the tab/window closes or reloads
    useEffect(() => {
      const handlePageHide = () => {
        doLogout();
      };

      // pagehide is reliable for SPA nav/close; keep beforeunload as extra safety
      window.addEventListener("pagehide", handlePageHide);
      window.addEventListener("beforeunload", handlePageHide);
      return () => {
        window.removeEventListener("pagehide", handlePageHide);
        window.removeEventListener("beforeunload", handlePageHide);
      };
    }, [doLogout]);


    // Poll backend for approved devices that are currently Offline
    useEffect(() => {
      const POLL_MS = 60_000; // 60s - adjust as you like
    
      const fetchOffline = async () => {
        try {
          const res = await axios.get(`${API}/approved-offline`);
          if (!res?.data?.success) return;
        
          const list = Array.isArray(res.data.devices) ? res.data.devices : [];
          setOfflineApproved(list);
        
          // detect newly-offline keys, but don't open modal on the very first poll
          const newSet = new Set(list.map(d => `${d.name}-${d.tenant_id}`));
          const prevSet = prevOfflineRef.current;

          const newly = list.filter(d => !prevSet.has(`${d.name}-${d.tenant_id}`));
          if (firstOfflinePollDone.current && newly.length > 0) {
            setShowOfflineModal(true);
          }

          prevOfflineRef.current = newSet;
          firstOfflinePollDone.current = true; // baseline established
        } catch (e) {
          // ignore transient errors
          // console.error(e);
        }
      };
    
      fetchOffline();                        // initial check
      const id = setInterval(fetchOffline, POLL_MS);  // keep checking
      return () => clearInterval(id);
    }, [API]);



    useEffect(() => {
      let cancelled = false;
      const POLL_MS = 60 * 1000; // 1 minute
      
      const poll = async () => {
        try {
          const res = await axios.get(`${API}/approved-offline-summary`);
          if (cancelled || !res.data || !res.data.success) return;
        
          const { total_offline, newly_offline = [], newly_recovered = [], first_run } = res.data;
        
          setOfflineApprovedCount(total_offline);
        
          // Skip alerts on the very first baseline
          if (!first_run) {
            if (newly_offline.length) {
              const names = newly_offline.map(d => `${d.name} (${d.tenant_id})`).join(", ");
              showToast(`New OFFLINE approved: ${names}`);
            }
            if (newly_recovered.length) {
              const names = newly_recovered.map(d => `${d.name} (${d.tenant_id})`).join(", ");
              showToast(`Recovered (back ONLINE): ${names}`);
            }
          }
        } catch (e) {
          // optional: console.warn("offline-summary poll failed", e);
        } finally {
          if (!cancelled) setTimeout(poll, POLL_MS);
        }
      };
    
      poll();
      return () => { cancelled = true; };
    }, [API]);// no deps → runs once


    // 2) Auto-logout after 6 minutes of inactivity
    useEffect(() => {
      const INACTIVITY_MS = 5 * 60 * 1000; // 5 minutes
      let timerId;

      const start = () => {
        clearTimeout(timerId);
        timerId = setTimeout(() => {
          doLogout();
        }, INACTIVITY_MS);
      };

      const onActivity = () => {
        if (!document.hidden) start();
      };

      const events = [
        "mousemove", "mousedown", "keydown", "scroll", "touchstart", "wheel",
        "visibilitychange"
      ];

      events.forEach(evt => window.addEventListener(evt, onActivity, { passive: true }));
      start();

      return () => {
        clearTimeout(timerId);
        events.forEach(evt => window.removeEventListener(evt, onActivity));
      };
    }, [doLogout]);


    // Κάθε φορά που αλλάζει tenant, καθάρισε την τρέχουσα λίστα συσκευών κ.λπ.
    useEffect(() => {
      setDevices([]);             // άδειασε τον πίνακα
      setSelectedApproved([]);    // καθάρισε τα τσεκαρισμένα
      //setFilterStatus("all");     // (προαιρετικό) reset στο φίλτρο κατάστασης
      //setApproveMessage("");      // (προαιρετικό) καθάρισε μηνύματα
      //setNoteSavedMsg("");        // (προαιρετικό) καθάρισε toast
      //// κλείσε modals που σχετίζονται με devices αν θέλεις:
      setShowMissingModal(false);
      setShowMissingPrompt(false);
    }, [selectedTenant]);




    const fetchUsers = async () => {
      try {
        const res = await axios.get(`${API}/users`);
        if (Array.isArray(res.data)) {
          setUsers(res.data);
        }
      } catch (err) {
        console.error("Failed to fetch users:", err);
      }
    };





    const fetchTemplates = async (filterType) => {
      const url = filterType ? `${API}/templates?type=${filterType}` : `${API}/templates`;
      const r = await axios.get(url);
      if (r.data?.success) {
        setTemplates(r.data.items || []);
        return r.data.items || [];
      }
      setTemplates([]);
      return [];
    };



    const openTemplateEditor = (t = null) => {
      // Αν έρχεται template => edit, αλλιώς new
      if (t) {
        setTmplForm({
          id: t.id,
          type: t.type || "offline",
          name: t.name || "",
          subject: t.subject || "",
          body: t.body || "",
        });
      } else {
        setTmplForm({
          id: null,
          type: templatesFilter === "all" ? "offline" : templatesFilter, // προ-επιλογή με βάση το filter
          name: "",
          subject: "",
          body: "",
        });
      }
      setShowTmplEditor(true);
    };
    
    const saveTemplateEditor = async () => {
      const payload = {
        type: tmplForm.type || "offline",
        name: tmplForm.name || "Untitled",
        subject: tmplForm.subject || "",
        body: tmplForm.body || "",
      };
    
      try {
        if (tmplForm.id) {
          // EDIT
          await axios.put(`${API}/templates/${tmplForm.id}`, payload);
        } else {
          // CREATE
          await axios.post(`${API}/templates`, payload);
        }
      
        // refresh λίστα με το active φίλτρο
        await fetchTemplates(templatesFilter === "all" ? undefined : templatesFilter);
      
        setShowTmplEditor(false);
        setTmplForm({ id: null, type: "offline", name: "", subject: "", body: "" });
        showToast("Template saved");
      } catch (e) {
        showToast("Failed to save template");
      }
    };







    const openTenantSettings = async () => {
      if (selectedTenant === "all") return;
      const t = tenants.find(x => x.name === selectedTenant);
      if (!t) return;
      await fetchTemplates();
      setTenantSettings({
        name: t.name,
        contacts: Array.isArray(t.contacts) ? t.contacts : [],
        monitoring_mode: t.monitoring_mode || "manual",
        auto_contacts: Array.isArray(t.auto_contacts) ? t.auto_contacts : [],
        default_template_offline_id: t.default_template_offline_id || "tmpl_off_default",
        default_template_online_id: t.default_template_online_id || "tmpl_on_default",
      });
      setShowTenantSettings(true);
    };

    const saveTenantSettings = async () => {
      const body = { ...tenantSettings };
      body.auto_contacts = (body.auto_contacts || []).filter(e => (body.contacts || []).includes(e));
        
      try {
        const r = await axios.post(`${API}/update-tenant-settings`, body);
        if (r.data?.success) {
          setShowTenantSettings(false);
          await fetchTenants();
          showToast("Tenant settings saved");
        } else {
          showToast(r.data?.message || "Failed to save tenant settings");
        }
      } catch (err) {
        const msg = err?.response?.data?.message || `Save failed (${err?.response?.status || "network"})`;
        showToast(msg);
      }
    };

    // Toggle selection for OFFLINE modal, but enforce single-tenant batch
    const toggleOfflineSelect = (row) => {
      const key = `${row.tenant_id}|${row.name}`;
      const already = selectedOfflineForEmail.some(x => `${x.tenant_id}|${x.name}` === key);
    
      if (!already) {
        // If first pick, lock tenant; else must match same tenant
        if (!selectedTenantForEmail) {
          setSelectedTenantForEmail(row.tenant_id);
        } else if (selectedTenantForEmail !== row.tenant_id) {
          showToast("You can only select devices from ONE client at a time.");
          return;
        }
        setSelectedOfflineForEmail(prev => [...prev, row]);
      } else {
        const after = selectedOfflineForEmail.filter(x => `${x.tenant_id}|${x.name}` !== key);
        setSelectedOfflineForEmail(after);
        if (after.length === 0) setSelectedTenantForEmail("");
      }
    };

    // Compose + send the manual OFFLINE email
    const sendOfflineEmail = async () => {
      if (!selectedTenantForEmail || selectedOfflineForEmail.length === 0) {
        showToast("Pick at least one device.");
        return;
      }
      if (!compose.recipients || compose.recipients.length === 0) {
        showToast("Choose at least one recipient.");
        return;
      }
    
      const payload = {
        tenant: selectedTenantForEmail,
        devices: selectedOfflineForEmail.map(d => d.name),
        template_id: compose.template_id || "tmpl_off_default",
        recipients: compose.recipients,
      };
    
      try {
        const r = await axios.post(`${API}/send-offline-email`, payload);
        if (r.data?.success) {
          const skipped = r.data.skipped?.length ? ` Skipped: ${r.data.skipped.join(", ")}` : "";
          showToast(`Email sent (${r.data.sent.length} devices).${skipped}`);
          // reset compose + selections
          setCompose({ recipients: [], template_id: "tmpl_off_default" });
          setSelectedOfflineForEmail([]);
          setSelectedTenantForEmail("");
          setShowComposeOfflineModal(false);
          // Optionally refresh offline list
          // re-poll or reopen modal triggers your existing effect
        } else {
          showToast(r.data?.message || "Failed to send");
        }
      } catch (e) {
        showToast("Server error while sending.");
      }
    };









    const handleDeleteTenant = async () => {
      try {
        const res = await axios.post(`${API}/delete-tenant`, {
          name: selectedTenantToDelete,
        });
        if (res.data.success) {
          setDeleteTenantMessage("Tenant deleted successfully.");
          setTimeout(() => {
            setShowDeleteTenantModal(false);
            setDeleteTenantMessage("");
            setSelectedTenantToDelete("");
            fetchTenants();
          }, 1000);
        } else {
          setDeleteTenantMessage(res.data.message || "Failed to delete tenant.");
        }
      } catch (err) {
        console.error("Error deleting tenant", err);
        setDeleteTenantMessage("Error occurred.");
      }
    };


    const handleDeleteUser = async () => {
      try {
        const res = await axios.post(`${API}/delete-user`, {
          username: selectedUser,
        });
        if (res.data.success) {
          setDeleteUserMessage("User deleted successfully.");
          setTimeout(() => {
            setShowDeleteUserModal(false);
            setDeleteUserMessage("");
            setSelectedUser("");
            fetchUsers();
          }, 1000);
        } else {
          setDeleteUserMessage(res.data.message || "Failed to delete user.");
        }
      } catch (err) {
        console.error("Error deleting user", err);
        setDeleteUserMessage("Error occurred.");
      }
    };



    const handleShowDevices = async (statusOverride) => {
      setLoading(true);
      try {
        let res;

        if (role === "user") {
          res = await axios.get(`${API}/approved-devices-live`);
        } else {
          res = await axios.get(`${API}/devices-live`);
        }


        if (res.data.success) {
          let filtered = res.data.devices;

          // tenant filter
          if (selectedTenant !== "all") {
            filtered = filtered.filter(d => d.tenant_id === selectedTenant);
          }

          // status filter (use override if provided, else current state)
          const status = statusOverride ?? filterStatus;
          if (statusOverride !== undefined) setFilterStatus(status);
          if (status !== "all") {
            filtered = filtered.filter(d => d.status === status);
          }

          setDevices(filtered);

          // keep checkboxes for existing rows only
          setSelectedApproved(prev => {
            const currentKeys = new Set(res.data.devices.map(d => `${d.name}-${d.tenant_id}`));
            return prev.filter(d => currentKeys.has(`${d.name}-${d.tenant_id}`));
          });
        } else {
          console.error("Fetch failed:", res.data.message);
        }
      } catch (err) {
        console.error("Fetch error:", err);
      } finally {
        setLoading(false);
      }
    };




    const handleShowApprovedDevices = async (statusOverride) => {
      setLoading(true);
      try {
        const res = await axios.get(`${API}/approved-devices-live`);

        if (res.data.success) {
          let filtered = res.data.devices;

          // tenant filter
          if (selectedTenant !== "all") {
            filtered = filtered.filter(d => d.tenant_id === selectedTenant);
          }

          // status filter (use override if provided, else current state)
          const status = statusOverride ?? filterStatus;
          if (statusOverride !== undefined) setFilterStatus(status);
          if (status !== "all") {
            filtered = filtered.filter(d => d.status === status);
          }

          setDevices(filtered);

          setSelectedApproved(prev => {
            const currentKeys = new Set(res.data.devices.map(d => `${d.name}-${d.tenant_id}`));
            return prev.filter(d => currentKeys.has(`${d.name}-${d.tenant_id}`));
          });
        }
      } catch (err) {
        console.error("Error fetching approved", err);
      } finally {
        setLoading(false);
      }
    };




    const fetchLogs = async () => {
      try {
        const res = await axios.get(`${API}/logs`);
        if (Array.isArray(res.data)) {
          setLogs(res.data.reverse()); // latest first
          setShowLogsModal(true);
        } else {
          console.error("Unexpected logs format", res.data);
        }
      } catch (err) {
        console.error("Failed to fetch logs", err);
      }
    };


    const handleAddUser = async () => {
      try {
        const res = await axios.post(`${API}/add-user`, newUser);
        if (res.data.success) {
          setAddUserMessage("User added successfully!");
          setTimeout(() => {
            setShowAddUserModal(false);
            setNewUser({ username: "", password: "", role: "user" });
            setAddUserMessage("");
          }, 1500);
        } else {
          setAddUserMessage(res.data.message || "Failed to add user.");
        }
      } catch (err) {
        console.error(err);
        setAddUserMessage("Error while adding user.");
      }
    };

    const handleAddTenant = async () => {
      try {
        const res = await axios.post(`${API}/add-tenant`, {
          ...newTenant,
          datacenter: "https://eu8-cloud.acronis.com",
        });
        if (res.data.success) {
          setAddTenantMessage("Tenant added successfully!");
          setTimeout(() => {
            setShowAddTenant(false);
            setAddTenantMessage("");
            fetchTenants();
            setNewTenant({ name: "", client_id: "", secret: "" });
          }, 1500);
        } else {
          setAddTenantMessage(res.data.message || "Failed to add tenant.");
        }
      } catch (error) {
        console.error(error);
        setAddTenantMessage("Error while adding tenant.");
      }
    };




    const toggleApproveFromList = (device) => {
      const key = `${device.name}-${device.tenant_id}`;
      setSelectedApproved(prev => {
        const hasIt = prev.some(d => `${d.name}-${d.tenant_id}` === key);
        return hasIt ? prev.filter(d => `${d.name}-${d.tenant_id}` !== key) : [...prev, device];
      });
    };





    const handleSaveApprovedDevices = async () => {
      try {
        // 1) LIVE devices
        const liveRes = await axios.get(`${API}/devices-live`);
        if (!liveRes.data.success) {
          console.error("Failed to fetch live devices");
          return;
        }
        const liveDevices = liveRes.data.devices || [];
        const liveKeys = new Set(
          liveDevices.map(d => `${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        // 2) RAW APPROVED (file)
        const approvedRes = await axios.get(`${API}/approved-devices`);
        const approvedRaw = Array.isArray(approvedRes.data) ? approvedRes.data : [];

        // 3) Tenant-filter approved file for comparison
        const approvedForTenant = selectedTenant === "all"
          ? approvedRaw
          : approvedRaw.filter(d => String(d.tenant_id).trim() === String(selectedTenant).trim());

        // 4) Missing from selection + approved file
        const missingFromSelected = (selectedApproved || []).filter(
          d => !liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );
        const missingFromApprovedFile = approvedForTenant.filter(
          d => !liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        const byKey = obj => `${String(obj.name).trim()}-${String(obj.tenant_id).trim()}`;
        const unionMissingMap = new Map();
        missingFromSelected.forEach(d => unionMissingMap.set(byKey(d), d));
        missingFromApprovedFile.forEach(d => unionMissingMap.set(byKey(d), d));
        const allMissing = Array.from(unionMissingMap.values());

        // 5) Only save devices that are live
        const confirmedDevices = (selectedApproved || []).filter(
          d => liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        if (allMissing.length > 0) {
          // show modal and let user choose to append to note and/or save
          setMissingList(allMissing);
          setPendingSaveConfirmed(confirmedDevices);
          setShowMissingPrompt(true);
          return; // wait for user action
        }

        // no missing – just save
        await postSaveApproved(confirmedDevices);

      } catch (err) {
        console.error("Error saving approved devices", err);
        setApproveMessage("Error occurred");
      }
    };



    const postSaveApproved = async (confirmedDevices) => {
      const saveRes = await axios.post(`${API}/save-approved-devices`, {
        user: username,
        devices: confirmedDevices
      });
      if (saveRes.data.success) {
        setApproveMessage("Approved devices saved!");
        setSelectedApproved([]); // clear checkboxes
        setTimeout(() => setApproveMessage(""), 1500);
      } else {
        setApproveMessage("Failed to save");
      }
    };


    const handleRemoveApprovedDevices = async () => {
      try {
        if (!selectedApproved || selectedApproved.length === 0) {
          showToast("Select at least one device to remove from approved.");
          return;
        }


        const res = await axios.post(`${API}/remove-approved-devices`, {
          user: username,
          devices: selectedApproved
        });

        if (res.data.success) {
          setApproveMessage(`Removed ${res.data.removed || 0} device(s) from approved.`);
          // refresh view: if currently viewing approved-only list, reload it; else reload all
          if (filterStatus === "all" && (role === "master" || role === "admin")) {
            await handleShowApprovedDevices();
          } else {
            await handleShowApprovedDevices(); // safest for this action
          }
          // clear checkboxes after action
          setSelectedApproved([]);
          setTimeout(() => setApproveMessage(""), 1500);
        } else {
          setApproveMessage("Failed to remove from approved");
        }
      } catch (err) {
        console.error("Error removing approved devices", err);
        setApproveMessage("Error occurred");
      }
    };

    const handleCleanupMissingApproved = async () => {
      try {
        // Optional: confirm with the operator
        if (!window.confirm(
          selectedTenant === "all"
            ? "Clean up missing approved devices across ALL tenants?"
            : `Clean up missing approved devices for tenant "${selectedTenant}"?`
        )) return;

        const body = { user: username };
        if (selectedTenant !== "all") body.tenant = selectedTenant;

        const res = await axios.post(`${API}/cleanup-missing-approved`, body);

        if (res.data.success) {
          const removed = res.data.removed || 0;
          setApproveMessage(`Cleanup complete. Removed ${removed} missing approved device(s).`);
          // Refresh approved list view (most relevant after cleanup)
          await handleShowApprovedDevices();
          // Clear any selections
          setSelectedApproved([]);
          setTimeout(() => setApproveMessage(""), 1500);
        } else {
          setApproveMessage("Cleanup failed");
        }
      } catch (err) {
        console.error("Error cleaning up missing approved devices", err);
        setApproveMessage("Error occurred");
      }
    };

    const handleShowAllMissingDevices = async () => {
      try {
        setLoading(true);

        const [liveRes, approvedRes] = await Promise.all([
          axios.get(`${API}/devices-live`),
          axios.get(`${API}/approved-devices`),
        ]);

        if (!liveRes.data.success) {
          console.error("Failed to fetch live devices");
          setLoading(false);
          return;
        }

        const liveDevices = liveRes.data.devices || [];
        const liveKeys = new Set(
          liveDevices.map(d => `${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        const approvedRaw = Array.isArray(approvedRes.data) ? approvedRes.data : [];

        // Approved but not live = missing
        const missing = approvedRaw.filter(
          d => !liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        // Sort by tenant, then name (nice to read)
        missing.sort((a, b) => {
          const t = String(a.tenant_id).localeCompare(String(b.tenant_id));
          return t !== 0 ? t : String(a.name).localeCompare(String(b.name));
        });

        setMissingAllTenants(missing);
        setShowMissingModal(true);
      } catch (err) {
        console.error("Error computing all missing devices", err);
        showToast("Error computing all missing devices.");
      } finally {
        setLoading(false);
      }

    };



    const handleLogMissingDevices = async () => {
      try {
        // 1) LIVE devices
        const liveRes = await axios.get(`${API}/devices-live`);
        if (!liveRes.data.success) return;
        const liveDevices = liveRes.data.devices || [];
        const liveKeys = new Set(
          liveDevices.map(d => `${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        // 2) RAW APPROVED (file)
        const approvedRes = await axios.get(`${API}/approved-devices`);
        const approvedRaw = Array.isArray(approvedRes.data) ? approvedRes.data : [];

        // 3) Scope the approved set we validate:
        //    If a tenant is selected, check only that tenant's approved; otherwise check all.
        const scopeApproved = selectedTenant === "all"
          ? approvedRaw
          : approvedRaw.filter(d => String(d.tenant_id).trim() === String(selectedTenant).trim());

        // 4) Compute missing from (a) selection + (b) approved file for the scoped tenant(s)
        const missingFromSelected = (selectedApproved || []).filter(
          d => !liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );
        const missingFromApprovedFile = scopeApproved.filter(
          d => !liveKeys.has(`${String(d.name).trim()}-${String(d.tenant_id).trim()}`)
        );

        // Union by key
        const byKey = obj => `${String(obj.name).trim()}-${String(obj.tenant_id).trim()}`;
        const unionMissingMap = new Map();
        missingFromSelected.forEach(d => unionMissingMap.set(byKey(d), d));
        missingFromApprovedFile.forEach(d => unionMissingMap.set(byKey(d), d));
        const allMissing = Array.from(unionMissingMap.values());

        if (allMissing.length === 0) {
          showToast("No missing devices found.");
          return;
        }


        // 5) Group by tenant_id so each tenant's note gets only their missing devices
        const byTenant = allMissing.reduce((acc, d) => {
          const tid = String(d.tenant_id).trim();
          (acc[tid] = acc[tid] || []).push(d);
          return acc;
        }, {});

        // If a specific tenant is selected, only log to that tenant’s note
        const targetTenants = selectedTenant === "all" ? Object.keys(byTenant) : [selectedTenant];

        // 6) Fetch all notes once, so we can append without clobbering others
        const notesRes = await axios.get(`${API}/notes`);
        const notesMap = (notesRes && notesRes.data) || {};

        // 7) Append and save per-tenant
        for (const tid of targetTenants) {
          const missingForTenant = (byTenant[tid] || []);
          if (missingForTenant.length === 0) continue;

          const existingNote = typeof notesMap[tid] === "string" ? notesMap[tid] : "";
          const missingList = missingForTenant.map(d => `${d.name}`).join(", ");
          const appended = `${existingNote}${existingNote ? "\n" : ""}Missing devices: ${missingList}`;

          await axios.post(`${API}/save-note`, {
            tenant: tid,
            note: appended,
            user: username
          });

          // If we’re currently viewing that tenant, update the local textarea content too
          if (tid === selectedTenant) {
            setTenantNote(appended);
          }
        }

        setNoteSavedMsg("Missing devices logged to appropriate tenant note(s).");
        setTimeout(() => setNoteSavedMsg(""), 2000);

      } catch (err) {
        console.error("Error logging missing devices", err);
      }
    };





    const renderButtons = () => {
    const userButtons = (
      <div className="button-group">
        <button
          className="glitch-button"
          onClick={() => handleShowDevices("all")}
        >
          Show All Devices
        </button>
        
        <button
          className="glitch-button"
          onClick={() => handleShowDevices("Online")}
        >
          Show Online Devices
        </button>
        
        <button
          className="glitch-button"
          onClick={() => handleShowDevices("Offline")}
        >
          Show Offline Devices
        </button>
        
        {/* Recovered also visible to simple users */}
        <button className="glitch-button" onClick={openRecovered}>
          Recovered Devices
        </button>
        
        {/* Always available to all roles */}
        <button
          className="glitch-button"
          onClick={handleShowAllMissingDevices}
          title="Show all missing approved devices across all tenants"
          style={{ marginLeft: "0.5rem" }}
        >
          Show All Missing (All Tenants)
        </button>
      </div>
    );


    const adminButtons = (
        <div className="button-group">
          <button className="glitch-button" onClick={() => setShowAddTenant(true)}>
            Add Tenant
          </button>
          <button className="glitch-button" onClick={() => setShowDeleteTenantModal(true)}>
            Delete Tenant
          </button>
          <button className="glitch-button" onClick={() => setShowAddUserModal(true)}>
            Add User
          </button>
          <button
            className="glitch-button"
            onClick={() => { fetchUsers(); setShowDeleteUserModal(true); }}
          >
            Delete User
          </button>


          <button className="glitch-button" onClick={() => handleShowApprovedDevices()}>
            Show Approved Devices Only
          </button>
          


          {userButtons}
        </div>
      );

      const masterButtons = (
        <div className="button-group">
          <button className="glitch-button" onClick={() => setShowAddTenant(true)}>
            Add Tenant
          </button>
          <button className="glitch-button" onClick={() => setShowDeleteTenantModal(true)}>
            Delete Tenant
          </button>
          <button className="glitch-button" onClick={() => setShowAddUserModal(true)}>
            Add User
          </button>
          <button
            className="glitch-button"
            onClick={() => { fetchUsers(); setShowDeleteUserModal(true); }}
          >
            Delete User
          </button>

          <button className="glitch-button" onClick={fetchLogs}>
            Show Logs
          </button>

          <button className="glitch-button" onClick={() => handleShowApprovedDevices()}>
            Show Approved Devices Only
          </button>
          



          {userButtons}
        </div>
      );

      switch (role) {
        case "master":
          return masterButtons;
        case "admin":
          return adminButtons;
        default:
          return userButtons;
      }
    };










    const handleSaveNote = async () => {
      try {
        const res = await axios.post(`${API}/save-note`, {
          tenant: selectedTenant,
          note: tenantNote,
          user: username
        });
        if (res.data.success) {
          setNoteSavedMsg("Note saved successfully.");
          setTimeout(() => setNoteSavedMsg(""), 1500);
        } else {
          setNoteSavedMsg("Failed to save note.");
        }
      } catch (err) {
        console.error("Error saving note", err);
        setNoteSavedMsg("Error occurred.");
      }
    };

    // show a small inline toast next to the buttons
    const showToast = (msg, ms = 2000) => {
      setNoteSavedMsg(msg);
      setTimeout(() => setNoteSavedMsg(""), ms);
    };


    return (
      <div className="dashboard-container">
        {/* ===== Top bar ===== */}
        <div className="top-bar">
          {/* LEFT: user + logout */}
          <div className="left-wrap">
            <div className="user-pill" title={`Role: ${displayRole}`}>
              <span className="user-name">👤 {displayUser}</span>
              {displayRole && <span className="role-badge">{displayRole}</span>}
            </div>

            <button className="btn logout-btn" onClick={doLogout} title="Logout">
              Logout
            </button>
          </div>

          <div className="spacer" />

          {/* RIGHT: change password + offline pill */}
          <div className="right-wrap">
            <button
              className="btn btn--outline"
              onClick={() => setShowChangePwd(true)}
              title="Change your password"
            >
              Change Password
            </button>

            <button
              className="offline-pill-btn"
              onClick={() => setShowOfflineModal(true)}
              title="Approved devices currently offline"
            >
              <span className="dot" />
              Offline approved: {offlineApprovedCount ?? 0}
            </button>

          </div>
        </div>

        {/* ===== Tenant selector + quick actions ===== */}
        <div className="tenant-dropdown">
          <label>Select Tenant: </label>
          <select
            value={selectedTenant}
            onChange={(e) => setSelectedTenant(e.target.value)}
          >
            <option value="all">All Tenants</option>
            {tenants.map((tenant, i) => (
              <option key={i} value={tenant.name}>
                {tenant.name}
              </option>
            ))}
          </select>
          
          {selectedTenant !== "all" && (
            <button className="action-btn" style={{ marginLeft: 8 }} onClick={openTenantSettings}>
              Tenant Settings
            </button>
          )}

          <button
            className="action-btn"
            style={{ marginLeft: 8 }}
            onClick={async () => {
              await fetchTemplates();   // all types
              setTemplatesFilter("all");
              setShowTemplatesModal(true);
            }}
          >
            Templates
          </button>
        </div>
          
        {/* ===== Tenant note (only when a tenant is selected) ===== */}
        {selectedTenant !== "all" && (
          <div className="tenant-note">
            <h4>Note for {selectedTenant}</h4>
            <textarea
              value={tenantNote}
              onChange={(e) => setTenantNote(e.target.value)}
              rows={4}
              style={{ width: "100%", maxWidth: "600px", marginBottom: "10px" }}
            />
            <div>
              <button className="action-btn" onClick={handleSaveNote}>
                Save Note
              </button>
              {noteSavedMsg && (
                <span style={{ marginLeft: "10px" }}>{noteSavedMsg}</span>
              )}
            </div>
          </div>
        )}


        {renderButtons()}

        {devices.length > 0 && (
          <div className="device-table-container">
            <table className="device-table">
              <thead>
                <tr>
                  {(role === "master" || role === "admin") && <th>Approve</th>}
                  <th>Device Name</th>
                  <th>Status</th>
                  {selectedTenant === "all" && <th>Tenant</th>}
                </tr>

              </thead>
              <tbody>
                {devices.map((device, index) => {
                  const key = `${device.name}-${device.tenant_id}`;
                  const isChecked = selectedApproved.some(d => `${d.name}-${d.tenant_id}` === key);

                  return (
                    <tr key={index}>
                      {(role === "master" || role === "admin") && (
                        <td>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleApproveFromList(device)}
                          />
                        </td>
                      )}
                      <td>{device.name}</td>
                      <td style={{ color: device.status === "Online" ? "green" : "red" }}>{device.status}</td>
                      {selectedTenant === "all" && <td>{device.tenant_id}</td>}
                    </tr>
                  );
                })}

              </tbody>
            </table>




            {(role === "master" || role === "admin") ? (
              // Admin/Master actions
              <div style={{ marginTop: "1rem" }}>
                <button
                  className="glitch-button"
                  onClick={handleSaveApprovedDevices}
                  disabled={selectedApproved.length === 0}
                  title={selectedApproved.length === 0 ? "Select devices first" : ""}
                >
                  Save Approved Devices
                </button>

                <button
                  className="glitch-button"
                  onClick={handleRemoveApprovedDevices}
                  disabled={selectedApproved.length === 0}
                  title={selectedApproved.length === 0 ? "Select devices first" : ""}
                  style={{ marginLeft: "0.5rem" }}
                >
                  Remove Selected from Approved
                </button>

                <button
                  className="glitch-button"
                  onClick={handleCleanupMissingApproved}
                  style={{ marginLeft: "0.5rem" }}
                  title={
                    selectedTenant === "all"
                      ? "Cleanup missing across ALL tenants"
                      : `Cleanup missing in "${selectedTenant}"`
                  }
                >
                  Cleanup Missing Approved
                </button>
                
                <button
                  className="glitch-button"
                  onClick={handleLogMissingDevices}
                  style={{ marginLeft: "0.5rem" }}
                >
                  Log Missing Devices to Note
                </button>
                
                {/* Visible to everyone too, but admins see it here */}
                <button
                  className="glitch-button"
                  onClick={handleShowAllMissingDevices}
                  style={{ marginLeft: "0.5rem" }}
                  title="Show all missing approved devices across all tenants"
                >
                  Show All Missing (All Tenants)
                </button>
                
                {approveMessage && <p>{approveMessage}</p>}
                {noteSavedMsg && <p>{noteSavedMsg}</p>}
              </div>
            ) : (
              // Simple user actions
              <div style={{ marginTop: "1rem" }}>
                <button
                  className="glitch-button"
                  onClick={handleLogMissingDevices}
                >
                  Log Missing Devices to Note
                </button>
            
                <button
                  className="glitch-button"
                  onClick={handleShowAllMissingDevices}
                  style={{ marginLeft: "0.5rem" }}
                  title="Show all missing approved devices across all tenants"
                >
                  Show All Missing (All Tenants)
                </button>
            
                {noteSavedMsg && <p>{noteSavedMsg}</p>}
              </div>
            )}
          </div>

            

        )}

        {showMissingPrompt && (
          <div className="modal-overlay">
            <div className="modal" style={{ maxWidth: 700, maxHeight: "80vh", overflowY: "auto" }}>
              <h3>Approved devices not found live{selectedTenant !== "all" ? ` in "${selectedTenant}"` : ""}</h3>
              <table style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Tenant</th>
                    <th>Device Name</th>
                  </tr>
                </thead>
                <tbody>
                  {missingList.map((d, i) => (
                    <tr key={i}>
                      <td>{d.tenant_id}</td>
                      <td>{d.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
                
              <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem", flexWrap: "wrap" }}>
                <button
                  className="glitch-button"
                  onClick={async () => {
                    // Append to notes (per-tenant) using your existing logic
                    await handleLogMissingDevices();
                    // Then save only those devices that are live
                    await postSaveApproved(pendingSaveConfirmed);
                    setShowMissingPrompt(false);
                    setMissingList([]);
                    setPendingSaveConfirmed([]);
                  }}
                >
                  Append to Note & Save
                </button>
                
                <button
                  className="glitch-button"
                  onClick={async () => {
                    await postSaveApproved(pendingSaveConfirmed);
                    setShowMissingPrompt(false);
                    setMissingList([]);
                    setPendingSaveConfirmed([]);
                  }}
                >
                  Save Without Logging
                </button>
                
                <button
                  className="glitch-button"
                  onClick={() => {
                    setShowMissingPrompt(false);
                    setMissingList([]);
                    setPendingSaveConfirmed([]);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        {showMissingModal && (
          <div className="modal-overlay">
            <div className="modal" style={{ maxHeight: "80vh", overflowY: "auto" }}>
              <h3>Missing Approved Devices (All Tenants)</h3>
              {missingAllTenants.length === 0 ? (
                <p>No missing devices 🎉</p>
              ) : (
                <table style={{ width: "100%" }}>
                  <thead>
                    <tr>
                      <th>Tenant</th>
                      <th>Device Name</th>
                    </tr>
                  </thead>
                  <tbody>
                    {missingAllTenants.map((d, i) => (
                      <tr key={i}>
                        <td>{d.tenant_id}</td>
                        <td>{d.name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div style={{ marginTop: "1rem" }}>
                <button className="glitch-button" onClick={() => setShowMissingModal(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
    {loading && (
      <div className="loading-overlay">
        <div className="modelViewPort loader-centered">
          <div className="eva">
            <div className="head">
              <div className="eyeChamber">
                <div className="eye"></div>
                <div className="eye"></div>
              </div>
            </div>
            <div className="body">
              <div className="hand"></div>
              <div className="hand"></div>
            </div>
            <div className="scannerThing"></div>
            <div className="scannerOrigin"></div>
          </div>
        </div>
      </div>
    )}




        {showAddTenant && (
          <div className="modal-overlay">
            <div className="modal">
              <h3>Add Tenant</h3>
              <input type="text" placeholder="Tenant Name" value={newTenant.name} onChange={(e) => setNewTenant({ ...newTenant, name: e.target.value })} />
              <input type="text" placeholder="Client ID" value={newTenant.client_id} onChange={(e) => setNewTenant({ ...newTenant, client_id: e.target.value })} />
              <input type="text" placeholder="Secret" value={newTenant.secret} onChange={(e) => setNewTenant({ ...newTenant, secret: e.target.value })} />
              <div style={{ marginTop: "1rem" }}>
                <button onClick={handleAddTenant} className="glitch-button">Add</button>
                <button onClick={() => setShowAddTenant(false)} className="glitch-button">Cancel</button>
              </div>
              {addTenantMessage && <p>{addTenantMessage}</p>}
            </div>
          </div>
        )}

        



        {showDeleteUserModal && (
          <div className="modal-overlay">
            <div className="modal">
              <h3>Delete User</h3>

              <select
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
              >
                <option value="">-- Select User --</option>
                {users.map((u, i) => (
                  <option
                    key={i}
                    value={u.username}
                    disabled={u.role === "master"}           // 👈 can't pick master
                  >
                    {u.username}{u.role === "master" ? " (protected)" : ""}
                  </option>
                ))}
              </select>
              
              {users.find(u => u.username === selectedUser)?.role === "master" && (
                <p style={{ color: "orange", marginTop: "0.5rem" }}>
                  Master user cannot be deleted.
                </p>
              )}

              <div style={{ marginTop: "1rem" }}>
                <button
                  className="glitch-button"
                  onClick={handleDeleteUser}
                  disabled={
                    !selectedUser ||
                    users.find(u => u.username === selectedUser)?.role === "master"
                  }                                             // 👈 block Delete if master (or none)
                  title={
                    !selectedUser
                      ? "Select a user"
                      : (users.find(u => u.username === selectedUser)?.role === "master"
                          ? "Master user cannot be deleted"
                          : "")
                  }
                >
                  Delete
                </button>
                
                <button
                  className="glitch-button"
                  onClick={() => setShowDeleteUserModal(false)}
                >
                  Cancel
                </button>
              </div>
                
              {deleteUserMessage && <p>{deleteUserMessage}</p>}
            </div>
          </div>
        )}





        {showOfflineModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target.classList.contains("modal-overlay")) setShowOfflineModal(false);
            }}
          >
            <div
              className="modal"
              style={{
                maxHeight: "80vh",
                overflowY: "auto",
                maxWidth: 900,   // wider modal
                width: "90vw",   // responsive width
              }}
            >
              <button
                className="modal-close"
                onClick={() => setShowOfflineModal(false)}
                aria-label="Close"
                title="Close"
              >
                ×
              </button>
            
              <h3 style={{ marginTop: 0 }}>Approved Devices Offline</h3>
            
              {offlineApproved.length === 0 ? (
                <p>All approved devices are online 🎉</p>
              ) : (
                <table style={{ width: "100%", fontSize: "0.85rem" }}>
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Tenant</th>
                      <th>Device Name</th>
                      <th>Status</th>
                      <th>Emailed</th>          {/* NEW column */}
                      <th>Offline since</th>
                    </tr>
                  </thead>
                  <tbody>
                    {offlineApproved.map((d, i) => {
                      const key = `${d.tenant_id}|${d.name}`;
                      const checked = selectedOfflineForEmail.some(
                        x => `${x.tenant_id}|${x.name}` === key
                      );
                    
                      const prettySince = d.offline_since
                        ? (() => { try { return new Date(d.offline_since).toLocaleString(); } catch { return d.offline_since; } })()
                        : "";
                    
                      const prettyEmailed = d.emailed_offline_at
                        ? (() => { try { return new Date(d.emailed_offline_at).toLocaleString(); } catch { return d.emailed_offline_at; } })()
                        : "";
                    
                      return (
                        <tr key={`${d.tenant_id}-${d.name}-${i}`}>
                          <td>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleOfflineSelect(d)}
                              title={
                                selectedTenantForEmail && selectedTenantForEmail !== d.tenant_id
                                  ? "You can only select devices from one tenant at a time"
                                  : ""
                              }
                            />
                          </td>
                          <td>{d.tenant_id}</td>
                          <td>{d.name}</td>
                          <td style={{ color: "red" }}>{d.status || "Offline"}</td>
                          <td title={prettyEmailed || "Not sent yet"}>
                            {d.emailed_offline_at ? "✅" : "—"}   {/* tick if emailed */}
                          </td>
                          <td>{prettySince || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
        
              <div
                style={{
                  marginTop: "1rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div>
                  <button
                    className="glitch-button"
                    onClick={async () => {
                      if (!selectedTenantForEmail || selectedOfflineForEmail.length === 0) {
                        showToast("Select devices (from one tenant) first.");
                        return;
                      }
                    
                      const list = await fetchTemplates("offline");     // get fresh list
                      const t = tenants.find(x => x.name === selectedTenantForEmail);
                      const offlineTmpls = (list || []).filter(tt => tt.type === "offline");
                    
                      const chosenId =
                        offlineTmpls.find(tt => tt.id === t?.default_template_offline_id)?.id ||
                        (offlineTmpls[0]?.id || ""); // pick first if default not found
                    
                      setCompose({
                        recipients: (t?.contacts || []).slice(0, 1),
                        template_id: chosenId,
                      });
                    
                      if (offlineTmpls.length === 0) {
                        showToast("No Offline templates yet. Create one in Templates.");
                      }
                    
                      setShowComposeOfflineModal(true);
                    }}

                    disabled={selectedOfflineForEmail.length === 0}
                    title={selectedOfflineForEmail.length === 0 ? "Select devices first" : ""}
                  >
                    Compose Offline Email
                  </button>
                </div>
                  
                <div>
                  <button className="glitch-button" onClick={() => setShowOfflineModal(false)}>
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}


        





        {showChangePwd && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target.classList.contains("modal-overlay")) setShowChangePwd(false);
            }}
          >
            <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 420 }}>
              <button className="modal-close" onClick={() => setShowChangePwd(false)} aria-label="Close">
                ×
              </button>
          
              <h3 style={{ marginTop: 0 }}>Change Password</h3>
          
              <div className="input-container">
                <input
                  type="password"
                  placeholder="Current password"
                  value={pwdForm.current}
                  onChange={(e) => setPwdForm({ ...pwdForm, current: e.target.value })}
                />
              </div>
          
              <div className="input-container">
                <input
                  type="password"
                  placeholder="New password"
                  minLength={8}
                  maxLength={16}
                  value={pwdForm.next}
                  onChange={(e) => setPwdForm({ ...pwdForm, next: e.target.value })}
                />
              </div>
          
              <div className="input-container">
                <input
                  type="password"
                  placeholder="Confirm new password"
                  minLength={8}
                  maxLength={16}
                  value={pwdForm.confirm}
                  onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })}
                />
              </div>
          
              {/* live policy feedback */}
              {pwdForm.next ? (
                checkPasswordPolicy(pwdForm.next).ok ? (
                  <div style={{ color: "green", fontSize: 12, marginTop: 6 }}>✓ Password meets policy</div>
                ) : (
                  <ul style={{ color: "#c33", fontSize: 12, marginTop: 6 }}>
                    {checkPasswordPolicy(pwdForm.next).issues.map((i, idx) => (
                      <li key={idx}>• {i}</li>
                    ))}
                  </ul>
                )
              ) : null}

              {pwdMessage && (
                <p style={{ color: pwdMessage.startsWith("Password changed") ? "green" : "red" }}>
                  {pwdMessage}
                </p>
              )}

              <div style={{ marginTop: 12 }}>
                <button
                  className="glitch-button"
                  onClick={handleChangePassword}
                  disabled={
                    !pwdForm.current ||
                    !pwdForm.next ||
                    !pwdForm.confirm ||
                    pwdForm.next !== pwdForm.confirm ||
                    !checkPasswordPolicy(pwdForm.next).ok
                  }
                >
                  Update Password
                </button>
                <button className="glitch-button" style={{ marginLeft: "0.5rem" }} onClick={() => setShowChangePwd(false)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}


        {showLogsModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target.classList.contains("modal-overlay")) setShowLogsModal(false);
            }}
          >
            <div
              className="modal logs-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="logsTitle"
            >
              <button
                className="modal-close"
                onClick={() => setShowLogsModal(false)}
                aria-label="Close"
                title="Close"
              >
                ×
              </button>
          
              <h3 id="logsTitle" style={{ marginTop: 0 }}>Activity Logs</h3>
          
              <div style={{ marginBottom: "1rem" }}>
                <label htmlFor="logFilterSel" style={{ marginRight: 8 }}>
                  Filter by Action:
                </label>
                <select
                  id="logFilterSel"
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                >
                  <option value="all">All</option>
                  {Array.from(new Set(logs.map((log) => log.action))).map((action, i) => (
                    <option key={i} value={action}>
                      {action}
                    </option>
                  ))}
                </select>
              </div>
                
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", fontSize: "0.85rem" }}>
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>User</th>
                      <th>Action</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(logs || [])
                      .filter((log) => logFilter === "all" || log.action === logFilter)
                      .map((log, index) => (
                        <tr key={index}>
                          <td>{new Date(log.timestamp).toLocaleString()}</td>
                          <td>{log.user}</td>
                          <td>{log.action}</td>
                          <td>{log.details}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
                    
              <div style={{ marginTop: "1rem", textAlign: "center" }}>
                <button className="glitch-button" onClick={() => setShowLogsModal(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}


        {showTemplatesModal && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target.classList.contains("modal-overlay")) setShowTemplatesModal(false);
            }}
          >
            <div
              className="modal"
              style={{ maxWidth: 860, width: "90vw", maxHeight: "80vh", overflowY: "auto" }}
            >
              <button className="modal-close" onClick={() => setShowTemplatesModal(false)}>×</button>
              <h3 style={{ marginTop: 0 }}>Templates</h3>
          
              {/* Filter + New template */}
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
                <div>
                  <label style={{ marginRight: 6 }}>Filter:</label>
                  <select
                    value={templatesFilter}
                    onChange={async (e) => {
                      const v = e.target.value;
                      setTemplatesFilter(v);
                      await fetchTemplates(v === "all" ? undefined : v);
                    }}
                  >
                    <option value="all">All</option>
                    <option value="offline">Offline</option>
                    <option value="online">Online</option>
                  </select>
                </div>
                  
                <button
                  className="glitch-button"
                  onClick={() => openTemplateEditor(null)}
                >
                  New Template
                </button>

              </div>
                
              <table style={{ width: "100%", fontSize: 13 }}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Name</th>
                    <th>Subject</th>
                    <th>Body (first line)</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(templates || []).map((t) => (
                    <tr key={t.id}>
                      <td>{t.type}</td>
                      <td>{t.name}</td>
                      <td>{t.subject}</td>
                      <td
                        style={{
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          maxWidth: 300,
                        }}
                      >
                        {(t.body || "").split("\n")[0]}
                      </td>
                      <td>
                        <button
                          className="glitch-button"
                          onClick={() => openTemplateEditor(t)}
                        >
                          Edit
                        </button>

                        
                        <button
                          className="glitch-button"
                          style={{ marginLeft: 6 }}
                          onClick={async () => {
                            if (!window.confirm("Delete template?")) return;
                            await axios.delete(`${API}/templates/${t.id}`);
                            await fetchTemplates(templatesFilter === "all" ? undefined : templatesFilter);
                          }}
                        >
                          Delete
                        </button>
                        
                        {/* Copy helpers */}
                        <button
                          className="glitch-button"
                          style={{ marginLeft: 6 }}
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(t.subject || "");
                              showToast("Subject copied");
                            } catch {
                              alert("Copy failed");
                            }
                          }}
                          title="Copy Subject"
                        >
                          Copy Subject
                        </button>
                        
                        <button
                          className="glitch-button"
                          style={{ marginLeft: 6 }}
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(t.body || "");
                              showToast("Body copied");
                            } catch {
                              alert("Copy failed");
                            }
                          }}
                          title="Copy Body"
                        >
                          Copy Body
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
                
              <div style={{ marginTop: 12, textAlign: "center" }}>
                <button className="glitch-button" onClick={() => setShowTemplatesModal(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}




        {showTmplEditor && (
          <div
            className="modal-overlay"
            onClick={(e) => {
              if (e.target.classList.contains("modal-overlay")) setShowTmplEditor(false);
            }}
          >
            <div className="modal" style={{ maxWidth: 720, width: "90vw", maxHeight: "85vh", overflowY: "auto" }}>
              <button className="modal-close" onClick={() => setShowTmplEditor(false)} aria-label="Close">×</button>
              <h3 style={{ marginTop: 0 }}>
                {tmplForm.id ? "Edit Template" : "New Template"}
              </h3>
          
              {/* Type */}
              <label>Type</label>
              <select
                value={tmplForm.type}
                onChange={(e) => setTmplForm(f => ({ ...f, type: e.target.value }))}
                style={{ marginBottom: 10 }}
              >
                <option value="offline">Offline</option>
                <option value="online">Online</option>
              </select>
          
              {/* Name */}
              <label>Name</label>
              <input
                type="text"
                placeholder="Template name"
                value={tmplForm.name}
                onChange={(e) => setTmplForm(f => ({ ...f, name: e.target.value }))}
                style={{ width: "100%", marginBottom: 10 }}
              />

              {/* Subject */}
              <label>Subject</label>
              <input
                type="text"
                placeholder="e.g. [{TENANT_NAME}] Devices Offline ({COUNT})"
                value={tmplForm.subject}
                onChange={(e) => setTmplForm(f => ({ ...f, subject: e.target.value }))}
                style={{ width: "100%", marginBottom: 10 }}
              />

              {/* Body */}
              <label>Body</label>
              <textarea
                placeholder={"Hello IT,\n\nThe following devices are offline:\n{DEVICE_LINES}\n\nDetected: {NOW}\n\nThanks,"}
                value={tmplForm.body}
                onChange={(e) => setTmplForm(f => ({ ...f, body: e.target.value }))}
                rows={14}
                style={{
                  width: "100%",
                  resize: "vertical",
                  whiteSpace: "pre-wrap", // για preview εντός textarea (κρατάει νέα γραμμή)
                  fontFamily: "inherit"
                }}
              />

              {/* Hints για placeholders */}
              <div style={{ fontSize: 12, color: "#666", marginTop: 8 }}>
                Available placeholders:&nbsp;
                <code>{`{TENANT_NAME}`}</code>,&nbsp;
                <code>{`{DEVICE_LINES}`}</code>,&nbsp;
                <code>{`{DEVICE_LIST}`}</code>,&nbsp;
                <code>{`{COUNT}`}</code>,&nbsp;
                <code>{`{NOW}`}</code>
              </div>
              
              <div style={{ marginTop: 12 }}>
                <button
                  className="glitch-button"
                  onClick={saveTemplateEditor}
                  disabled={!tmplForm.name.trim()}
                  title={!tmplForm.name.trim() ? "Name is required" : ""}
                >
                  Save
                </button>
                <button
                  className="glitch-button"
                  style={{ marginLeft: 8 }}
                  onClick={() => setShowTmplEditor(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}



        {showDeleteTenantModal && (
          <div className="modal-overlay">
            <div className="modal">
              <h3>Delete Tenant</h3>
              <select value={selectedTenantToDelete} onChange={(e) => setSelectedTenantToDelete(e.target.value)}>
                <option value="">-- Select Tenant --</option>
                {tenants.map((t, i) => (
                  <option key={i} value={t.name}>{t.name}</option>
                ))}
              </select>
              <div style={{ marginTop: "1rem" }}>
                <button className="glitch-button" onClick={handleDeleteTenant}>Delete</button>
                <button className="glitch-button" onClick={() => setShowDeleteTenantModal(false)}>Cancel</button>
              </div>
              {deleteTenantMessage && <p>{deleteTenantMessage}</p>}
            </div>
          </div>
        )}


        {showTenantSettings && (
          <div className="modal-overlay" onClick={(e) => {
            if (e.target.classList.contains("modal-overlay")) setShowTenantSettings(false);
          }}>
            <div className="modal" style={{ maxWidth: 560 }}>
              <button className="modal-close" onClick={() => setShowTenantSettings(false)}>×</button>
              <h3 style={{ marginTop: 0 }}>Tenant Settings — {tenantSettings.name}</h3>
        
              {/* Contacts editor */}
              <label>IT Contacts </label>
              <input
                type="text"
                placeholder="it1@example.com, it2@example.com / it3@example.com - it4@example.com"
                value={(tenantSettings.contacts || []).join(", ")}
                onChange={(e) => {
                  // split on comma, slash, semicolon, any spaces, or space-dash-space
                  const list = e.target.value
                    .split(/\s*[,/;]\s*|\s-\s|\s+/)
                    .map(s => s.trim())
                    .filter(Boolean);
                  setTenantSettings(prev => ({ ...prev, contacts: list }));
                }}
              />

              {/* Monitoring mode */}
              <label style={{ marginTop: 10 }}>Monitoring Mode</label>
              <select
                value={tenantSettings.monitoring_mode}
                onChange={(e) => setTenantSettings(prev => ({ ...prev, monitoring_mode: e.target.value }))}
              >
                <option value="manual">Manual</option>
                <option value="automatic">Automatic</option>
              </select>
              
              {/* Auto recipients (subset of contacts) */}
              <label style={{ marginTop: 10 }}>Auto-Email Recipients</label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {(tenantSettings.contacts || []).map((em, i) => {
                  const on = (tenantSettings.auto_contacts || []).includes(em);
                  return (
                    <label key={i} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          setTenantSettings(prev => {
                            const set = new Set(prev.auto_contacts || []);
                            if (e.target.checked) set.add(em); else set.delete(em);
                            return { ...prev, auto_contacts: Array.from(set) };
                          });
                        }}
                      />
                      {em}
                    </label>
                  );
                })}
              </div>
              
              {/* Default templates */}
              <div style={{ display: "flex", gap: 12, marginTop: 10 }}>
                <div style={{ flex: 1 }}>
                  <label>Default OFFLINE template</label>
                  <select
                    value={tenantSettings.default_template_offline_id}
                    onChange={(e) => setTenantSettings(prev => ({ ...prev, default_template_offline_id: e.target.value }))}
                  >
                    {(templates || []).filter(t => t.type === "offline").map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              </div>

                  
              <div style={{ marginTop: 12 }}>
                <button
                  className="glitch-button"
                  onClick={async () => { await saveTenantSettings(); }}
                >
                  Save
                </button>
                <button className="glitch-button" style={{ marginLeft: 8 }} onClick={() => setShowTenantSettings(false)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}






        {showComposeOfflineModal && (
          <div className="modal-overlay" onClick={(e) => {
            if (e.target.classList.contains("modal-overlay")) setShowComposeOfflineModal(false);
          }}>
            <div className="modal" style={{ maxWidth: 520 }}>
              <button className="modal-close" onClick={() => setShowComposeOfflineModal(false)}>×</button>
              <h3 style={{ marginTop: 0 }}>Send Offline Email</h3>
        
              <div style={{ marginBottom: 10 }}>
                <div><strong>Client:</strong> {selectedTenantForEmail}</div>
                <div style={{ fontSize: 12, color: "#666" }}>
                  Devices: {selectedOfflineForEmail.map(d => d.name).join(", ")}
                </div>
              </div>
        
              <label style={{ display: "block", marginTop: 8 }}>Recipients</label>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                {(tenants.find(t => t.name === selectedTenantForEmail)?.contacts || []).map((em, i) => {
                  const on = (compose.recipients || []).includes(em);
                  return (
                    <label key={i} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          setCompose(prev => {
                            const set = new Set(prev.recipients || []);
                            if (e.target.checked) set.add(em); else set.delete(em);
                            return { ...prev, recipients: Array.from(set) };
                          });
                        }}
                      />
                      {em}
                    </label>
                  );
                })}
              </div>
              
              <label style={{ display: "block", marginTop: 8 }}>Template</label>
              <select
                value={compose.template_id}
                onChange={(e) => setCompose(prev => ({ ...prev, template_id: e.target.value }))}
              >
                {(templates || []).filter(t => t.type === "offline").map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              
              <div style={{ marginTop: 12 }}>
                <button className="glitch-button" onClick={sendOfflineEmail}>
                  Send Email
                </button>
                <button className="glitch-button" style={{ marginLeft: 8 }} onClick={() => setShowComposeOfflineModal(false)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

      

      {showRecoveredModal && (
        <div className="modal-overlay" onClick={(e) => {
          if (e.target.classList.contains("modal-overlay")) setShowRecoveredModal(false);
        }}>
          <div className="modal" style={{ maxWidth: 700, maxHeight: "80vh", overflowY: "auto" }}>
            <button className="modal-close" onClick={() => setShowRecoveredModal(false)}>×</button>
            <h3 style={{ marginTop: 0 }}>Recovered (Offline → Online)</h3>
            <div style={{ margin: "6px 0 10px 0" }}>
              <button
                className="glitch-button"
                onClick={async () => {
                  await fetchTemplates("online");
                  setTemplatesFilter("online");
                  setShowTemplatesModal(true);
                }}
                title="Open Online-email templates to copy/paste"
              >
                Online Templates
              </button>
            </div>

            {(recovered || []).length === 0 ? (
              <p>No recovered items yet.</p>
            ) : (
              <table style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Tenant</th>
                    <th>Device</th>
                    <th>Online at</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {recovered.map((r) => (
                    <tr key={r.id}>
                      <td>{r.tenant_id}</td>
                      <td>{r.device}</td>
                      <td>{new Date(r.online_at).toLocaleString()}</td>
                      <td>
                        <button className="glitch-button" onClick={() => deleteRecovered(r.id)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div style={{ marginTop: 12, textAlign: "center" }}>
              <button className="glitch-button" onClick={() => setShowRecoveredModal(false)}>Close</button>
            </div>
          </div>
        </div>
      )}



      
        {showAddUserModal && (
          <div className="modal-overlay">
            <div className="modal">
              <h3>Add New User</h3>
              <input type="text" placeholder="Username" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
              <input type="password" placeholder="Password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
              <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
              <div style={{ marginTop: "1rem" }}>
                <button className="glitch-button" onClick={handleAddUser}>Add</button>
                <button className="glitch-button" onClick={() => setShowAddUserModal(false)}>Cancel</button>
              </div>
              {addUserMessage && <p>{addUserMessage}</p>}
            </div>
          </div>
        )}

      </div>
    );

  }

  export default Dashboard;
