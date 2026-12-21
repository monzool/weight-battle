defmodule WeightBattle.GoogleIdentity do
  @moduledoc false

  @keys_url "https://www.googleapis.com/oauth2/v3/certs"

  def verify(token, client_id, nonce)
      when is_binary(token) and byte_size(token) <= 8192 and is_binary(client_id) and
             is_binary(nonce) do
    with [header, payload, signature] <- String.split(token, ".", parts: 4),
         {:ok, %{"alg" => "RS256", "kid" => kid}} <- decode_segment(header),
         {:ok,
          %{
            "aud" => ^client_id,
            "nonce" => ^nonce,
            "iss" => issuer,
            "exp" => expires,
            "sub" => sub
          }} <-
           decode_segment(payload),
         true <- issuer in ["https://accounts.google.com", "accounts.google.com"],
         true <- is_integer(expires) and expires > System.system_time(:second),
         true <- is_binary(sub) and sub != "",
         {:ok, signature} <- Base.url_decode64(signature, padding: false),
         {:ok, key} <- public_key(kid),
         true <- :public_key.verify(header <> "." <> payload, :sha256, signature, key) do
      {:ok, sub}
    else
      _ -> :error
    end
  end

  def verify(_, _, _), do: :error

  defp decode_segment(segment) do
    with {:ok, bytes} <- Base.url_decode64(segment, padding: false), do: Jason.decode(bytes)
  end

  defp public_key(kid) do
    with {:ok, %{status: 200, body: %{"keys" => keys}}} <-
           Req.get(@keys_url, retry: false, receive_timeout: 5_000),
         %{"n" => modulus, "e" => exponent} <-
           Enum.find(keys, &match?(%{"kid" => ^kid, "kty" => "RSA"}, &1)),
         {:ok, modulus} <- Base.url_decode64(modulus, padding: false),
         {:ok, exponent} <- Base.url_decode64(exponent, padding: false) do
      {:ok, {:RSAPublicKey, :binary.decode_unsigned(modulus), :binary.decode_unsigned(exponent)}}
    else
      _ -> :error
    end
  end
end
