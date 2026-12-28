import os
import tempfile
import modal

# Imagem enxuta com python-audio-separator (UVR) e boto3 (para Cloudflare R2)
image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "audio-separator[gpu]",
        "boto3",
        "requests",
        "fastapi[standard]",
    )
)

app = modal.App("piuke-vocal-worker")


@app.function(
    image=image,
    gpu="T4",
    timeout=300,
    secrets=[modal.Secret.from_name("piuke-r2-secrets")],
)
@modal.fastapi_endpoint(method="POST")
def separate_vocals(payload: dict):
    """
    Recebe: { "track_id": "abc123", "audio_url": "https://...", "duration_sec": 210 }
    Retorna: { "instrumental_url": "...", "vocals_url": "..." }
    """
    import boto3
    import requests
    from audio_separator.separator import Separator

    track_id = payload.get("track_id")
    audio_url = payload.get("audio_url")
    duration_sec = float(payload.get("duration_sec", 0))

    if not track_id or not audio_url:
        return {"error": "track_id e audio_url são obrigatórios."}

    # Regra de proteção: máximo de 7 minutos (420 segundos)
    if duration_sec > 420:
        return {"error": "Limite máximo de 7 minutos excedido."}

    with tempfile.TemporaryDirectory() as tmpdir:
        input_path = os.path.join(tmpdir, "input_audio.mp3")
        r = requests.get(audio_url, timeout=60)
        r.raise_for_status()
        with open(input_path, "wb") as f:
            f.write(r.content)

        # Separa mantendo backing vocals (UVR_MDXNET_KARA_2)
        separator = Separator(output_dir=tmpdir, output_format="mp3")
        separator.load_model(model_filename="UVR_MDXNET_KARA_2.onnx")
        output_files = separator.separate(input_path)

        inst_file = next((f for f in output_files if "Instrumental" in f), None)
        voc_file = next((f for f in output_files if "Vocals" in f), None)

        # Envia para Cloudflare R2 (10 GB grátis, sem taxa de tráfego)
        s3 = boto3.client(
            "s3",
            endpoint_url=os.environ["R2_ENDPOINT_URL"],
            aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        )
        bucket = os.environ["R2_BUCKET_NAME"]
        public_base = os.environ["R2_PUBLIC_URL"].rstrip("/")

        inst_key = f"stems/{track_id}/instrumental.mp3"
        voc_key = f"stems/{track_id}/vocals.mp3"

        s3.upload_file(
            os.path.join(tmpdir, inst_file),
            bucket,
            inst_key,
            ExtraArgs={"ContentType": "audio/mpeg"},
        )
        s3.upload_file(
            os.path.join(tmpdir, voc_file),
            bucket,
            voc_key,
            ExtraArgs={"ContentType": "audio/mpeg"},
        )

        return {
            "track_id": track_id,
            "instrumental_url": f"{public_base}/{inst_key}",
            "vocals_url": f"{public_base}/{voc_key}",
        }
