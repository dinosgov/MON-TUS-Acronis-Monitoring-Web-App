// src/Login.js
import React, { useState } from "react";
import "./Login.css";

const SUPPORT_EMAIL = "support@example.com";


const Login = ({ onLogin }) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    try {
      const response = await fetch("http://localhost:5000/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = await response.json();

      if (data.success) {
        onLogin(data.role, data.username); // pass both role and username
      } else {
        setError(data.message || "Invalid credentials");
      }
    } catch (err) {
      console.error("Login error:", err);
      setError("Server error. Please try again.");
    }
  };

  return (
    <div className="login-wrapper">
      <form className="form" onSubmit={handleSubmit}>
        <div className="form-title"><span>Sign in</span></div>
        <div className="title-2"><span>MON-TUS</span></div>
        <div className="form-title"><span>dinos_gov</span></div>

        <div className="input-container">
          <input
            placeholder="Username"
            type="text"
            className="input-mail"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>

        <div className="input-container">
          <input
            placeholder="Password"
            type="password"
            className="input-pwd"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        <button className="submit" type="submit">
          <span className="sign-text">Login</span>
        </button>

        {error && (
          <p className="error" style={{ color: "red", textAlign: "center" }}>
            {error}
          </p>
        )}

        <p className="signup-link">
          Don’t have access?{" "}
          <a
            className="up"
            href={`mailto:${SUPPORT_EMAIL}?subject=${
              encodeURIComponent("Acronis Dashboard Access Request")
            }&body=${
              encodeURIComponent(
                `Hi Admin,\n\nI can't sign in to the Acronis monitoring dashboard.\n\nUsername: ${username || "(unknown)"}\n\nThanks.`
              )
            }`}
          >
            Contact Admin
          </a>
        </p>

        <section className="bg-stars">
          <span className="star"></span>
          <span className="star"></span>
          <span className="star"></span>
          <span className="star"></span>
        </section>
      </form>
    </div>
  );

};

export default Login;
