import React, { useState, useEffect } from "react";
import Login from "./Login";
import Dashboard from "./Dashboard";
import "./App.css";

function App() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [userRole, setUserRole] = useState("");
  const [username, setUsername] = useState("");

  // Restore session from localStorage
  useEffect(() => {
    const savedRole = localStorage.getItem("role");
    const savedUsername = localStorage.getItem("username");
    if (savedRole && savedUsername) {
      setUserRole(savedRole);
      setUsername(savedUsername);
      setLoggedIn(true);
    }
  }, []);

  const handleLogin = (role, user) => {
    setUserRole(role);
    setUsername(user);
    setLoggedIn(true);
    localStorage.setItem("role", role);
    localStorage.setItem("username", user);
  };

  const handleLogout = () => {
    setLoggedIn(false);
    setUserRole("");
    setUsername("");
    localStorage.removeItem("role");
    localStorage.removeItem("username");
  };

  return (
    <div className="App">
      {loggedIn ? (
        <Dashboard
          role={userRole}
          username={username}
          onLogout={handleLogout}
        />
      ) : (
        <Login onLogin={handleLogin} />
      )}
    </div>
  );
}

export default App;
