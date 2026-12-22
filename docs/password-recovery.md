# Passwords & Recovery

The Companion settings password, Chrome extension settings password and relay credentials are distinct. Existing PBKDF2 hashes cannot be decrypted or displayed. This feature does not change the user's Windows account password, enable access for guests, or retrieve operating-system or browser-saved website credentials.

## How to enable

- Update through the existing signed Companion and extension release channels and deploy the matching relay/PWA.
- **Companion:** on PC, open Settings. If locked, use **Forgot password?**, choose and confirm a new password, and verify the current Windows account through the native prompt. Unlock with the new password. In General, choose **Enroll / regenerate phone password recovery key…**. Explicitly opt in and re-enter the current Companion password.
- **Extension:** open the Chrome extension options, unlock with the settings password, and explicitly enroll encrypted password recovery. Existing unenrolled forgotten extension passwords have no secure predecessor-independent recovery method and remain locked; never reset the storage or bypass authentication to get them back. An enrolled recovery code can reset the password locally.
- Securely save the separate 43-character recovery code generated for each app. Recovery codes are shown at enrollment and cannot be retrieved from the target later. Enrollment is a necessary one-time local approval, not a reinstall or change to relay settings.
- In the owner phone's Settings, open **Passwords & Recovery**. Refresh availability. Enter the correct recovery code for that target every time, then reveal, copy, change, or recover the password. The copy is revealed for at most 30 seconds and cleared when leaving the section, backgrounding or disconnecting. The phone clipboard is outside the app's control.
- Turn off password storage locally or through the authenticated phone option. A local password or trusted relay-scope change invalidates an old enrollment. Re-enroll if needed.

## Security model

The target generates a 256-bit recovery seed and derives distinct authentication and vault encryption keys with HKDF-SHA256. The vault key and full recovery code are not stored. The authentication key alone cannot decrypt the recoverable password ciphertext. Companion protects local vault state with Windows current-user DPAPI; Chrome stores the authentication key in its local profile, not sync storage; the vault ciphertext uses independent AES-GCM encryption. The password verifier remains salted PBKDF2.

The relay only forwards authenticated-encryption envelopes. It verifies a guarded owner connection and routes to the exact connected target; guests do not get password availability or messages. The destination requires a fresh, bounded, expiring one-time challenge and proof of the enrolled recovery key, cryptographically binds action and direction, and does not persist request payloads at the relay or Neon. Password changes replace the verifier and opt-in encrypted copy, preserve unrelated preferences, and do not restart the app to perform the change.

The PWA necessarily trusts the web application code delivered by the owner's HTTPS relay. Encryption prevents the transport and database from seeing plaintext in normal operation; it cannot protect secrets against a malicious or compromised origin serving modified JavaScript, a browser already controlled by malware, or an administrator or local user able to change the app's files. A stolen full recovery code plus authenticated owner connection permits recovery; store it separately and keep it private. Never share it with support, a chat, or other people.

Successful interactive Windows account verification depends on OS/provider support. Automated fixtures validate cancellation, wrong proof, one-use challenge, settings and backup preservation, and package upgrade; the actual Windows Hello or secure credential dialog still needs an interactive verification on the target PC.
