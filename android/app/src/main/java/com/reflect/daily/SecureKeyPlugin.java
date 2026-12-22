package com.reflect.daily;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Stores the user's DeepSeek API key encrypted with a non-exportable AES-GCM
 * key held by Android Keystore. Only ciphertext and the random IV are written
 * to app-private SharedPreferences. The plaintext key is never written to
 * localStorage, the MobileDb store, logs or the plaintext sync file.
 */
@CapacitorPlugin(name = "SecureKey")
public class SecureKeyPlugin extends Plugin {

    private static final String KEY_ALIAS = "reflect_mobile_ai_key_v1";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String PREFS = "reflect_secure_key_v1";
    private static final String PREF_CIPHERTEXT = "ciphertext";
    private static final String PREF_IV = "iv";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build();
        generator.init(spec);
        return generator.generateKey();
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        try {
            getOrCreateKey();
            result.put("available", true);
            call.resolve(result);
        } catch (Exception error) {
            result.put("available", false);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject result = new JSObject();
        try {
            SharedPreferences prefs = prefs();
            String ciphertext = prefs.getString(PREF_CIPHERTEXT, null);
            String iv = prefs.getString(PREF_IV, null);
            if (ciphertext == null || iv == null) {
                result.put("value", (String) null);
                call.resolve(result);
                return;
            }
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(
                    Cipher.DECRYPT_MODE,
                    key,
                    new GCMParameterSpec(GCM_TAG_BITS, Base64.decode(iv, Base64.NO_WRAP))
            );
            byte[] plain = cipher.doFinal(Base64.decode(ciphertext, Base64.NO_WRAP));
            result.put("value", new String(plain, StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("无法从安全存储读取 API Key，请重新填写。", "SECURE_KEY_READ_FAILED");
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.trim().isEmpty()) {
            call.reject("API Key 不能为空。", "INVALID_INPUT");
            return;
        }
        try {
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String ciphertext = Base64.encodeToString(encrypted, Base64.NO_WRAP);
            String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
            boolean saved = prefs()
                    .edit()
                    .putString(PREF_CIPHERTEXT, ciphertext)
                    .putString(PREF_IV, iv)
                    .commit();
            if (!saved) {
                call.reject("写入安全存储失败。", "SECURE_KEY_WRITE_FAILED");
                return;
            }
            JSObject result = new JSObject();
            result.put("saved", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("无法将 API Key 写入 Android Keystore。", "SECURE_KEY_WRITE_FAILED");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            boolean clearedPrefs = prefs()
                    .edit()
                    .remove(PREF_CIPHERTEXT)
                    .remove(PREF_IV)
                    .commit();
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);
            if (!clearedPrefs) {
                call.reject("清除安全存储失败。", "SECURE_KEY_REMOVE_FAILED");
                return;
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("清除安全存储中的 API Key 失败。", "SECURE_KEY_REMOVE_FAILED");
        }
    }
}
