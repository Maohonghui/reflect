export interface SecretStore {
  isAvailable(): boolean
  /** Encrypts plaintext into an ASCII-safe string suitable for the settings table. */
  encryptString(plain: string): string
  decryptString(payload: string): string
}
