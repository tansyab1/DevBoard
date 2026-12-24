# ASVS Level 2 checklist — DevBoard

Source of the IDs: OWASP Application Security Verification Standard 5.0.0 (CC BY-SA 4.0), https://github.com/OWASP/ASVS. This list holds the IDs and section names, not the texts. It covers all 253 requirements of Level 1 and Level 2.

**This is a plan, not a result.** Nothing has been verified, because no code exists. T-135 fills the column "Result" with passed, failed or not applicable, and names the evidence.

| Plan | Meaning | Count |
|---|---|---|
| Planned | A requirement or task of this specification covers it | 131 |
| N/A | DevBoard has no such function; the reason is given | 104 |
| Deployment | Depends on the host or the operator; checked at the deployment stage | 10 |
| Gap | Not covered yet. T-135 cannot pass until it is closed or a reason is accepted | 8 |

## Gaps
- **V7.1.2:** The number of parallel sessions is not limited or documented. Document it in T-133.
- **V7.5.2:** R-046 and T-155 let the owner end all sessions at once. Still missing: a list of the active sessions, ending a single one, and a fresh sign-in before it. T-135 decides whether that is accepted or built.
- **V11.1.1, V11.1.2:** ADR-0002 names the keys, but there is no single key policy and inventory. Write it in T-133.
- **V14.3.1:** `Clear-Site-Data` at sign-out is not in the architecture. T-112 and T-155 add it, with the value `cache`.
- **V15.1.1, V15.2.1:** No written time limits for updates after a vulnerability. Write them in T-133.
- **V15.1.2:** No document asks for a software bill of materials. T-138 adds it.

## V1 Encoding and Sanitization

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V1.1.1 | 2 | Encoding and Sanitization Architecture | Planned | NR-010, T-050 | not run |
| V1.1.2 | 2 | Encoding and Sanitization Architecture | Planned | NR-010, T-050 | not run |
| V1.2.1 | 1 | Injection Prevention | Planned | React escaping, NR-010; URLs built with `URL`, T-032, T-050 | not run |
| V1.2.2 | 1 | Injection Prevention | Planned | React escaping, NR-010; URLs built with `URL`, T-032, T-050 | not run |
| V1.2.3 | 1 | Injection Prevention | Planned | React escaping, NR-010; URLs built with `URL`, T-032, T-050 | not run |
| V1.2.4 | 1 | Injection Prevention | Planned | NR-024, T-002, T-018 | not run |
| V1.2.5 | 1 | Injection Prevention | Planned | No child process with outside input; lint rule in T-002 | not run |
| V1.2.6 | 2 | Injection Prevention | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.2.7 | 2 | Injection Prevention | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.2.8 | 2 | Injection Prevention | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.2.9 | 2 | Injection Prevention | Planned | Outside text is never used as a pattern; T-076 searches by substring | not run |
| V1.3.1 | 1 | Sanitization | Planned | NR-010, T-050 | not run |
| V1.3.2 | 1 | Sanitization | Planned | No `eval`; CSP without `unsafe-eval` in production, NR-011 | not run |
| V1.3.3 | 2 | Sanitization | Planned | NR-010, T-050 | not run |
| V1.3.4 | 2 | Sanitization | Planned | SVG and images are not rendered, NR-010 | not run |
| V1.3.5 | 2 | Sanitization | Planned | NR-010, T-050 | not run |
| V1.3.6 | 2 | Sanitization | Planned | NR-012, T-032 | not run |
| V1.3.7 | 2 | Sanitization | Planned | No templates from outside text; fixed message catalogue, T-016 | not run |
| V1.3.8 | 2 | Sanitization | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.3.9 | 2 | Sanitization | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.3.10 | 2 | Sanitization | Planned | No templates from outside text; fixed message catalogue, T-016 | not run |
| V1.3.11 | 2 | Sanitization | N/A | No LDAP, XPath, LaTeX, JNDI, memcache or mail | not run |
| V1.4.1 | 2 | Memory, String, and Unmanaged Code | N/A | Memory-safe language, no native code of our own | not run |
| V1.4.2 | 2 | Memory, String, and Unmanaged Code | N/A | Memory-safe language, no native code of our own | not run |
| V1.4.3 | 2 | Memory, String, and Unmanaged Code | N/A | Memory-safe language, no native code of our own | not run |
| V1.5.1 | 1 | Safe Deserialization | N/A | No XML parser | not run |
| V1.5.2 | 2 | Safe Deserialization | Planned | YAML, TOML and JSON with schema, no custom tags, alias limit 0: R-012, R-020 | not run |

## V2 Validation and Business Logic

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V2.1.1 | 1 | Validation and Business Logic Documentation | Planned | requirements.md, openapi.yaml | not run |
| V2.1.2 | 2 | Validation and Business Logic Documentation | Planned | requirements.md, openapi.yaml | not run |
| V2.1.3 | 2 | Validation and Business Logic Documentation | Planned | requirements.md, openapi.yaml | not run |
| V2.2.1 | 1 | Input Validation | Planned | Zod on the server, NR-009, T-014 | not run |
| V2.2.2 | 1 | Input Validation | Planned | Zod on the server, NR-009, T-014 | not run |
| V2.2.3 | 2 | Input Validation | Planned | requirements.md, openapi.yaml | not run |
| V2.3.1 | 1 | Business Logic Security | Planned | R-005, R-008, R-039 | not run |
| V2.3.2 | 2 | Business Logic Security | Planned | R-005, R-008, R-039 | not run |
| V2.3.3 | 2 | Business Logic Security | Planned | NR-016, T-031, T-052, T-066, T-109 | not run |
| V2.3.4 | 2 | Business Logic Security | Planned | NR-016, T-031, T-052, T-066, T-109 | not run |
| V2.4.1 | 2 | Anti-automation | Planned | NR-009, T-015 | not run |

## V3 Web Frontend Security

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V3.2.1 | 1 | Unintended Content Interpretation | Planned | NR-010, T-050 | not run |
| V3.2.2 | 1 | Unintended Content Interpretation | Planned | NR-010, T-050 | not run |
| V3.3.1 | 1 | Cookie Setup | Planned | NR-008, T-028 | not run |
| V3.3.2 | 2 | Cookie Setup | Planned | NR-008, T-028 | not run |
| V3.3.3 | 2 | Cookie Setup | Planned | NR-008, T-028 | not run |
| V3.3.4 | 2 | Cookie Setup | Planned | NR-008, T-028 | not run |
| V3.4.1 | 1 | Browser Security Mechanism Headers | Planned | NR-011, T-011 | not run |
| V3.4.2 | 1 | Browser Security Mechanism Headers | Planned | No CORS header is sent, T-011 | not run |
| V3.4.3 | 2 | Browser Security Mechanism Headers | Planned | NR-011, T-011 | not run |
| V3.4.4 | 2 | Browser Security Mechanism Headers | Planned | NR-011, T-011 | not run |
| V3.4.5 | 2 | Browser Security Mechanism Headers | Planned | NR-011, T-011 | not run |
| V3.4.6 | 2 | Browser Security Mechanism Headers | Planned | NR-011, T-011 | not run |
| V3.5.1 | 1 | Browser Origin Separation | Planned | NR-008, T-028 | not run |
| V3.5.2 | 1 | Browser Origin Separation | N/A | CORS preflight is not the defence; `Sec-Fetch-Site` and `Origin` are | not run |
| V3.5.3 | 1 | Browser Origin Separation | Planned | NR-008, T-028 | not run |
| V3.5.4 | 2 | Browser Origin Separation | Deployment | One application per host name; the operator chooses the host | not run |
| V3.5.5 | 2 | Browser Origin Separation | N/A | No `postMessage` listener | not run |
| V3.7.1 | 2 | Other Browser Security Considerations | Planned | ADR-0001; NR-019 | not run |
| V3.7.2 | 2 | Other Browser Security Considerations | Planned | Automatic redirects only to the fixed GitHub sign-in address, T-029 | not run |

## V4 API and Web Service

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V4.1.1 | 1 | Generic Web Service Security | Planned | T-014 and contract tests of T-013 | not run |
| V4.1.2 | 2 | Generic Web Service Security | Planned | Caddy redirects to `https`, T-022. A replacement proxy is up to the operator | not run |
| V4.1.3 | 2 | Generic Web Service Security | Planned | NR-009, T-015: trusted proxy hops | not run |
| V4.2.1 | 2 | HTTP Message Structure Validation | Planned | Current Caddy and Node, one proxy in front, T-022 | not run |
| V4.3.1 | 2 | GraphQL | N/A | DevBoard has no GraphQL API and no WebSocket | not run |
| V4.3.2 | 2 | GraphQL | N/A | DevBoard has no GraphQL API and no WebSocket | not run |
| V4.4.1 | 1 | WebSocket | N/A | DevBoard has no GraphQL API and no WebSocket | not run |
| V4.4.2 | 2 | WebSocket | N/A | DevBoard has no GraphQL API and no WebSocket | not run |
| V4.4.3 | 2 | WebSocket | N/A | DevBoard has no GraphQL API and no WebSocket | not run |
| V4.4.4 | 2 | WebSocket | N/A | DevBoard has no GraphQL API and no WebSocket | not run |

## V5 File Handling

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V5.1.1 | 2 | File Handling Documentation | N/A | No upload and no download of files | not run |
| V5.2.1 | 1 | File Upload and Content | Planned | Repository files over 1 MB are refused, NR-010, T-051 | not run |
| V5.2.2 | 1 | File Upload and Content | N/A | No upload and no download of files | not run |
| V5.2.3 | 2 | File Upload and Content | N/A | No upload and no download of files | not run |
| V5.3.1 | 1 | File Storage | N/A | No upload and no download of files | not run |
| V5.3.2 | 1 | File Storage | Planned | No outside text in file paths; files are kept in the database | not run |
| V5.4.1 | 2 | File Download | N/A | No upload and no download of files | not run |
| V5.4.2 | 2 | File Download | N/A | No upload and no download of files | not run |
| V5.4.3 | 2 | File Download | N/A | No upload and no download of files | not run |

## V6 Authentication

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V6.1.1 | 1 | Authentication Documentation | Planned | NR-009, T-015 | not run |
| V6.1.2 | 2 | Authentication Documentation | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.1.3 | 2 | Authentication Documentation | N/A | Only one way to sign in | not run |
| V6.2.1 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.2 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.3 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.4 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.5 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.6 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.7 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.8 | 1 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.9 | 2 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.10 | 2 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.11 | 2 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.2.12 | 2 | Password Security | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.3.1 | 1 | General Authentication Security | Planned | NR-009, T-015 | not run |
| V6.3.2 | 1 | General Authentication Security | Planned | No default account; `OWNER_GITHUB_ID` is required, T-010 | not run |
| V6.3.3 | 2 | General Authentication Security | Deployment | Multi-factor sign-in happens at GitHub. The guide asks the owner to turn it on, T-133 | not run |
| V6.3.4 | 2 | General Authentication Security | N/A | Only one way to sign in | not run |
| V6.4.1 | 1 | Authentication Factor Lifecycle and Recovery | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.4.2 | 1 | Authentication Factor Lifecycle and Recovery | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.4.3 | 2 | Authentication Factor Lifecycle and Recovery | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.4.4 | 2 | Authentication Factor Lifecycle and Recovery | N/A | No passwords: GitHub signs the owner in (ADR-0003) | not run |
| V6.5.1 | 2 | General Multi-factor authentication requirements | N/A | Multi-factor methods belong to GitHub | not run |
| V6.5.2 | 2 | General Multi-factor authentication requirements | N/A | Multi-factor methods belong to GitHub | not run |
| V6.5.3 | 2 | General Multi-factor authentication requirements | N/A | Multi-factor methods belong to GitHub | not run |
| V6.5.4 | 2 | General Multi-factor authentication requirements | N/A | Multi-factor methods belong to GitHub | not run |
| V6.5.5 | 2 | General Multi-factor authentication requirements | N/A | Multi-factor methods belong to GitHub | not run |
| V6.6.1 | 2 | Out-of-Band authentication mechanisms | N/A | Multi-factor methods belong to GitHub | not run |
| V6.6.2 | 2 | Out-of-Band authentication mechanisms | N/A | Multi-factor methods belong to GitHub | not run |
| V6.6.3 | 2 | Out-of-Band authentication mechanisms | N/A | Multi-factor methods belong to GitHub | not run |
| V6.8.1 | 2 | Authentication with an Identity Provider | N/A | Only one way to sign in | not run |
| V6.8.2 | 2 | Authentication with an Identity Provider | N/A | No ID token and no SAML; the identity comes from `GET /user` over TLS | not run |
| V6.8.3 | 2 | Authentication with an Identity Provider | N/A | No ID token and no SAML; the identity comes from `GET /user` over TLS | not run |
| V6.8.4 | 2 | Authentication with an Identity Provider | N/A | Proposed reason: the requirement applies only if an application expects a certain strength, method or time of the sign-in. DevBoard expects none; it checks the account ID only. The guide asks the owner to use two-factor sign-in (T-133). T-135 confirms or rejects this reason | not run |

## V7 Session Management

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V7.1.1 | 2 | Session Management Documentation | Planned | ADR-0003 | not run |
| V7.1.2 | 2 | Session Management Documentation | Gap | The number of parallel sessions is not limited or documented. Document it in T-133 | not run |
| V7.1.3 | 2 | Session Management Documentation | Planned | ADR-0003 | not run |
| V7.2.1 | 1 | Fundamental Session Management Security | Planned | NR-008, T-028, T-029 | not run |
| V7.2.2 | 1 | Fundamental Session Management Security | Planned | NR-008, T-028, T-029 | not run |
| V7.2.3 | 1 | Fundamental Session Management Security | Planned | NR-008, T-028, T-029 | not run |
| V7.2.4 | 1 | Fundamental Session Management Security | Planned | NR-008, T-028, T-029 | not run |
| V7.3.1 | 2 | Session Timeout | Planned | NR-008, T-028, T-029 | not run |
| V7.3.2 | 2 | Session Timeout | Planned | NR-008, T-028, T-029 | not run |
| V7.4.1 | 1 | Session Termination | Planned | R-038, T-112 | not run |
| V7.4.2 | 1 | Session Termination | Planned | "Delete all data" ends every session, R-039 | not run |
| V7.4.3 | 2 | Session Termination | N/A | Authentication factors are not managed here | not run |
| V7.4.4 | 2 | Session Termination | Planned | R-038, T-112 | not run |
| V7.4.5 | 2 | Session Termination | Planned | R-046, T-155: "Sign out everywhere". The owner is the only user and administrator | not run |
| V7.5.1 | 2 | Defenses Against Session Abuse | N/A | No account attribute that affects sign-in can be changed | not run |
| V7.5.2 | 2 | Defenses Against Session Abuse | Gap | R-046 and T-155 let the owner end all sessions at once. Still missing: a list of the active sessions, ending a single one, and a fresh sign-in before it. T-135 decides whether that is accepted or built | not run |
| V7.6.1 | 2 | Federated Re-authentication | Planned | ADR-0003 | not run |
| V7.6.2 | 2 | Federated Re-authentication | Planned | NR-008, T-028, T-029 | not run |

## V8 Authorization

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V8.1.1 | 1 | Authorization Documentation | Planned | ADR-0003; one role | not run |
| V8.1.2 | 2 | Authorization Documentation | Planned | ADR-0003; one role | not run |
| V8.2.1 | 1 | General Authorization Design | Planned | NR-008, T-028 | not run |
| V8.2.2 | 1 | General Authorization Design | Planned | NR-008, T-028 | not run |
| V8.2.3 | 2 | General Authorization Design | Planned | Fixed fields in openapi.yaml, T-013, T-014 | not run |
| V8.3.1 | 1 | Operation Level Authorization | Planned | NR-008, T-028 | not run |
| V8.4.1 | 2 | Other Authorization Considerations | N/A | One owner per instance | not run |

## V9 Self-contained Tokens

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V9.1.1 | 1 | Token source and integrity | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.1.2 | 1 | Token source and integrity | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.1.3 | 1 | Token source and integrity | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.2.1 | 1 | Token content | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.2.2 | 2 | Token content | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.2.3 | 2 | Token content | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |
| V9.2.4 | 2 | Token content | N/A | DevBoard accepts no self-contained token. Its App JWT is only sent to GitHub | not run |

## V10 OAuth and OIDC

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V10.1.1 | 2 | Generic OAuth and OIDC Security | Planned | Tokens stay on the server, NR-007 | not run |
| V10.1.2 | 2 | Generic OAuth and OIDC Security | Planned | `state` and PKCE, R-001, T-029 | not run |
| V10.2.1 | 2 | OAuth Client | Planned | `state` and PKCE, R-001, T-029 | not run |
| V10.2.2 | 2 | OAuth Client | N/A | Only one way to sign in | not run |
| V10.3.1 | 2 | OAuth Resource Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.3.2 | 2 | OAuth Resource Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.3.3 | 2 | OAuth Resource Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.3.4 | 2 | OAuth Resource Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.1 | 1 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.2 | 1 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.3 | 1 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.4 | 1 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.5 | 1 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.6 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.7 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.8 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.9 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.10 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.4.11 | 2 | OAuth Authorization Server | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.5.1 | 2 | OIDC Client | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.5.2 | 2 | OIDC Client | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.5.3 | 2 | OIDC Client | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.5.4 | 2 | OIDC Client | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.5.5 | 2 | OIDC Client | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.6.1 | 2 | OpenID Provider | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.6.2 | 2 | OpenID Provider | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.7.1 | 2 | Consent Management | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.7.2 | 2 | Consent Management | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |
| V10.7.3 | 2 | Consent Management | N/A | DevBoard is no resource server, authorisation server, OIDC client or provider | not run |

## V11 Cryptography

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V11.1.1 | 2 | Cryptographic Inventory and Documentation | Gap | ADR-0002 names the keys, but there is no single key policy and inventory. Write it in T-133 | not run |
| V11.1.2 | 2 | Cryptographic Inventory and Documentation | Gap | ADR-0002 names the keys, but there is no single key policy and inventory. Write it in T-133 | not run |
| V11.2.1 | 2 | Secure Cryptography Implementation | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.2.2 | 2 | Secure Cryptography Implementation | Planned | Algorithm is stored with the sealed key, T-041 | not run |
| V11.2.3 | 2 | Secure Cryptography Implementation | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.3.1 | 1 | Encryption Algorithms | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.3.2 | 1 | Encryption Algorithms | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.3.3 | 2 | Encryption Algorithms | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.4.1 | 1 | Hashing and Hash-based Functions | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.4.2 | 2 | Hashing and Hash-based Functions | N/A | No passwords are stored and no key is derived from one | not run |
| V11.4.3 | 2 | Hashing and Hash-based Functions | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |
| V11.4.4 | 2 | Hashing and Hash-based Functions | N/A | No passwords are stored and no key is derived from one | not run |
| V11.5.1 | 2 | Random Values | Planned | NR-008, T-028 | not run |
| V11.6.1 | 2 | Public Key Cryptography | Planned | `node:crypto` and `jose`; ADR-0002, T-041 | not run |

## V12 Secure Communication

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V12.1.1 | 1 | General TLS Security Guidance | Deployment | The reference proxy is tested for TLS 1.2 and 1.3 in T-152 (NR-011). A replacement proxy is checked at deployment, SR-16 | not run |
| V12.1.2 | 2 | General TLS Security Guidance | Deployment | The reference proxy is tested for TLS 1.2 and 1.3 in T-152 (NR-011). A replacement proxy is checked at deployment, SR-16 | not run |
| V12.1.3 | 2 | General TLS Security Guidance | N/A | No client certificates | not run |
| V12.2.1 | 1 | HTTPS Communication with External Facing Services | Deployment | NR-011 refuses `http` in production; the certificate comes with the host | not run |
| V12.2.2 | 1 | HTTPS Communication with External Facing Services | Deployment | NR-011 refuses `http` in production; the certificate comes with the host | not run |
| V12.3.1 | 2 | General Service to Service Communication Security | Planned | TLS 1.2 or higher at the proxy (NR-011, T-152), to PostgreSQL (NR-024, T-018, T-152, T-141, T-121), and to every outside host (T-032) | not run |
| V12.3.2 | 2 | General Service to Service Communication Security | Planned | Certificates are checked on every outbound call, T-032 | not run |
| V12.3.3 | 2 | General Service to Service Communication Security | N/A | `web` and `worker` do not call each other over HTTP; `proxy` and `web` share one private network | not run |
| V12.3.4 | 2 | General Service to Service Communication Security | N/A | `web` and `worker` do not call each other over HTTP; `proxy` and `web` share one private network | not run |

## V13 Configuration

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V13.1.1 | 2 | Configuration Documentation | Planned | Architecture §2, §3; NR-012 | not run |
| V13.2.1 | 2 | Backend Communication Configuration | Planned | NR-024, T-018, T-022 | not run |
| V13.2.2 | 2 | Backend Communication Configuration | Planned | NR-024, T-018, T-022 | not run |
| V13.2.3 | 2 | Backend Communication Configuration | Planned | NR-024, T-018, T-022 | not run |
| V13.2.4 | 2 | Backend Communication Configuration | Planned | NR-012, T-032 | not run |
| V13.2.5 | 2 | Backend Communication Configuration | Planned | NR-012, T-032 | not run |
| V13.3.1 | 2 | Secret Management | Deployment | Secrets come from files or the environment, `_FILE` form in T-010; the store depends on the host | not run |
| V13.3.2 | 2 | Secret Management | Planned | NR-007, T-022 | not run |
| V13.4.1 | 1 | Unintended Information Leakage | Planned | Image holds build output only, T-022, T-138 | not run |
| V13.4.2 | 2 | Unintended Information Leakage | Planned | Image holds build output only, T-022, T-138 | not run |
| V13.4.3 | 2 | Unintended Information Leakage | Planned | Image holds build output only, T-022, T-138 | not run |
| V13.4.4 | 2 | Unintended Information Leakage | Planned | `TRACE` is refused, T-011 | not run |
| V13.4.5 | 2 | Unintended Information Leakage | Planned | Metrics and health of `worker` have no public port, T-022 | not run |

## V14 Data Protection

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V14.1.1 | 2 | Data Protection Documentation | Planned | Architecture §6 | not run |
| V14.1.2 | 2 | Data Protection Documentation | Planned | Architecture §6 | not run |
| V14.2.1 | 1 | General Data Protection | Planned | No key, token, session or confirmation text is in an address. The `code` and `state` of GitHub sign-in are, as OAuth requires; they work once and are kept out of logs. Proposed reason for the rest: names of private repositories and search text are in page addresses so that the owner can link and reload. Only the signed-in owner uses them, `Referrer-Policy` keeps them from other sites, answers are `no-store`, and logs leave them out (NR-011, NR-014, T-011, T-120). T-135 confirms or rejects this reason | not run |
| V14.2.2 | 2 | General Data Protection | Planned | `no-store`, NR-011 | not run |
| V14.2.3 | 2 | General Data Protection | Planned | NR-012, R-043 | not run |
| V14.2.4 | 2 | General Data Protection | Planned | NR-013, NR-014 | not run |
| V14.3.1 | 1 | Client-side Data Protection | Gap | `Clear-Site-Data` at sign-out is not in the architecture. T-112 and T-155 add it, with the value `cache` | not run |
| V14.3.2 | 2 | Client-side Data Protection | Planned | `no-store`, NR-011 | not run |
| V14.3.3 | 2 | Client-side Data Protection | Planned | Only theme and density are stored in the browser, T-035 | not run |

## V15 Secure Coding and Architecture

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V15.1.1 | 1 | Secure Coding and Architecture Documentation | Gap | No written time limits for updates after a vulnerability. Write them in T-133 | not run |
| V15.1.2 | 2 | Secure Coding and Architecture Documentation | Gap | No document asks for a software bill of materials. T-138 adds it | not run |
| V15.1.3 | 2 | Secure Coding and Architecture Documentation | Planned | Architecture §8, §10; ADR-0006 | not run |
| V15.2.1 | 1 | Security Architecture and Dependencies | Gap | No written time limits for updates after a vulnerability. Write them in T-133 | not run |
| V15.2.2 | 2 | Security Architecture and Dependencies | Planned | NR-010, NR-009, R-037 | not run |
| V15.2.3 | 2 | Security Architecture and Dependencies | Planned | Image holds build output only, T-022, T-138 | not run |
| V15.3.1 | 1 | Defensive Coding | Planned | Fixed fields in openapi.yaml, T-013, T-014 | not run |
| V15.3.2 | 2 | Defensive Coding | Planned | NR-012: redirects only on `api.github.com` | not run |
| V15.3.3 | 2 | Defensive Coding | Planned | Fixed fields in openapi.yaml, T-013, T-014 | not run |
| V15.3.4 | 2 | Defensive Coding | Planned | NR-009, T-015: trusted proxy hops | not run |
| V15.3.5 | 2 | Defensive Coding | Planned | TypeScript strict, ESLint, T-001, T-002 | not run |
| V15.3.6 | 2 | Defensive Coding | Planned | TypeScript strict, ESLint, T-001, T-002 | not run |
| V15.3.7 | 2 | Defensive Coding | Planned | Repeated query parameters are refused, T-014 | not run |

## V16 Security Logging and Error Handling

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V16.1.1 | 2 | Security Logging Documentation | Planned | Architecture §8 | not run |
| V16.2.1 | 2 | General Logging | Planned | NR-014, NR-023, T-012 | not run |
| V16.2.2 | 2 | General Logging | Deployment | Logs use UTC; the clock is up to the host | not run |
| V16.2.3 | 2 | General Logging | Planned | NR-014, NR-023, T-012 | not run |
| V16.2.4 | 2 | General Logging | Planned | NR-014, NR-023, T-012 | not run |
| V16.2.5 | 2 | General Logging | Planned | NR-014, NR-023, T-012 | not run |
| V16.3.1 | 2 | Security Events | Planned | NR-023, T-033 | not run |
| V16.3.2 | 2 | Security Events | Planned | NR-023, T-033 | not run |
| V16.3.3 | 2 | Security Events | Planned | NR-023, T-033 | not run |
| V16.3.4 | 2 | Security Events | Planned | NR-023, T-033 | not run |
| V16.4.1 | 2 | Log Protection | Planned | NR-014, NR-023, T-012 | not run |
| V16.4.2 | 2 | Log Protection | Deployment | Protection and transfer of logs depend on the host, NR-022 | not run |
| V16.4.3 | 2 | Log Protection | Deployment | Protection and transfer of logs depend on the host, NR-022 | not run |
| V16.5.1 | 2 | Error Handling | Planned | NR-023, T-014, T-108 | not run |
| V16.5.2 | 2 | Error Handling | Planned | R-032, NR-015 | not run |
| V16.5.3 | 2 | Error Handling | Planned | NR-008, T-010, T-028: closed by default | not run |

## V17 WebRTC

| ID | Level | Section | Plan | Covered by, or reason | Result |
|---|---|---|---|---|---|
| V17.1.1 | 2 | TURN Server | N/A | No WebRTC | not run |
| V17.2.1 | 2 | Media | N/A | No WebRTC | not run |
| V17.2.2 | 2 | Media | N/A | No WebRTC | not run |
| V17.2.3 | 2 | Media | N/A | No WebRTC | not run |
| V17.2.4 | 2 | Media | N/A | No WebRTC | not run |
| V17.3.1 | 2 | Signaling | N/A | No WebRTC | not run |
| V17.3.2 | 2 | Signaling | N/A | No WebRTC | not run |
