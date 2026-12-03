package com.taverna.amigos;

import android.app.Activity;
import android.os.CancellationSignal;
import android.util.Log;

import androidx.core.content.ContextCompat;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialCancellationException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "Passkey")
public class PasskeyPlugin extends Plugin {

    private static final String TAG = "PasskeyPlugin";

    @PluginMethod
    public void authenticate(PluginCall call) {
        String optionsJson = call.getString("optionsJson");
        if (optionsJson == null || optionsJson.isEmpty()) {
            call.reject("Opções inválidas.", "INVALID_OPTIONS");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Tela indisponível. Tente novamente.", "NO_ACTIVITY");
            return;
        }

        try {
            new JSONObject(optionsJson); // valida que é JSON

            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetPublicKeyCredentialOption(optionsJson))
                .build();

            CredentialManager credentialManager =
                CredentialManager.create(activity.getApplicationContext());

            credentialManager.getCredentialAsync(
                activity,
                request,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        if (response.getCredential() instanceof PublicKeyCredential) {
                            PublicKeyCredential credential =
                                (PublicKeyCredential) response.getCredential();
                            JSObject result = new JSObject();
                            result.put("credentialJson", credential.getAuthenticationResponseJson());
                            call.resolve(result);
                        } else {
                            call.reject("Resposta inesperada ao autenticar.", "FAILED");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException error) {
                        Log.e(TAG, "authenticate falhou: " + error.getType(), error);
                        if (error instanceof GetCredentialCancellationException) {
                            call.reject("Autenticação cancelada.", "CANCELLED");
                        } else if (error instanceof NoCredentialException) {
                            call.reject(
                                "Nenhuma chave de acesso encontrada neste dispositivo.",
                                "NO_CREDENTIAL"
                            );
                        } else {
                            call.reject("Não foi possível entrar com a chave de acesso.", "FAILED");
                        }
                    }
                }
            );
        } catch (Exception e) {
            Log.e(TAG, "authenticate: erro inesperado", e);
            call.reject("Não foi possível entrar com a chave de acesso.", "FAILED");
        }
    }

    @PluginMethod
    public void register(PluginCall call) {
        String optionsJson = call.getString("optionsJson");
        if (optionsJson == null || optionsJson.isEmpty()) {
            call.reject("Opções inválidas.", "INVALID_OPTIONS");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Tela indisponível. Tente novamente.", "NO_ACTIVITY");
            return;
        }

        try {
            new JSONObject(optionsJson); // valida que é JSON

            // Repassa as opções do servidor como estão (inclui excludeCredentials).
            CreatePublicKeyCredentialRequest request =
                new CreatePublicKeyCredentialRequest(optionsJson);

            CredentialManager credentialManager =
                CredentialManager.create(activity.getApplicationContext());

            credentialManager.createCredentialAsync(
                activity,
                request,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse response) {
                        if (response instanceof CreatePublicKeyCredentialResponse) {
                            CreatePublicKeyCredentialResponse r =
                                (CreatePublicKeyCredentialResponse) response;
                            JSObject result = new JSObject();
                            result.put("credentialJson", r.getRegistrationResponseJson());
                            call.resolve(result);
                        } else {
                            call.reject("Resposta inesperada ao criar a chave.", "FAILED");
                        }
                    }

                    @Override
                    public void onError(CreateCredentialException error) {
                        Log.e(TAG, "register falhou: " + error.getType(), error);
                        if (error instanceof CreateCredentialCancellationException) {
                            call.reject("Cadastro de chave de acesso cancelado.", "CANCELLED");
                        } else {
                            call.reject("Não foi possível criar a chave de acesso.", "FAILED");
                        }
                    }
                }
            );
        } catch (Exception e) {
            Log.e(TAG, "register: erro inesperado", e);
            call.reject("Não foi possível criar a chave de acesso.", "FAILED");
        }
    }
}