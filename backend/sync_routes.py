import os
import sqlite3
import statistics
from datetime import datetime
from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/sync", tags=["AutoSync"])
DB_PATH = os.getenv("PIUKE_DB_PATH", "piuke.db")


def init_sync_db():
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS youtube_offset_votes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id TEXT NOT NULL,
            track_signature TEXT NOT NULL,
            offset_sec REAL NOT NULL,
            has_burned_lyrics INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
        """
    )
    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_yt_video_id
        ON youtube_offset_votes (video_id)
        """
    )
    conn.commit()
    conn.close()


init_sync_db()


class OffsetSubmission(BaseModel):
    videoId: str = Field(..., min_length=5, max_length=32, pattern=r"^[a-zA-Z0-9_-]{5,32}$")
    trackSignature: str = Field(default="unknown", max_length=200)
    offsetSec: float = Field(..., ge=-60.0, le=120.0)
    hasBurnedLyrics: bool = False


@router.get("/offset/{video_id}")
def get_automatic_offset(video_id: str):
    cleaned_id = video_id.strip()
    if not cleaned_id or not all(c.isalnum() or c in "-_" for c in cleaned_id) or not (5 <= len(cleaned_id) <= 32):
        return {"found": False, "videoId": video_id, "offsetSec": 0.0, "confidenceSamples": 0, "preferVideoNativeLyrics": False}
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute(
        "SELECT offset_sec, has_burned_lyrics FROM youtube_offset_votes WHERE video_id = ?",
        (cleaned_id,),
    )
    rows = cur.fetchall()
    conn.close()

    if not rows:
        return {
            "found": False,
            "videoId": video_id,
            "offsetSec": 0.0,
            "confidenceSamples": 0,
            "preferVideoNativeLyrics": False,
        }

    offsets = [r[0] for r in rows]
    burned_votes = sum(r[1] for r in rows)
    return {
        "found": True,
        "videoId": video_id,
        "offsetSec": round(float(statistics.median(offsets)), 3),
        "confidenceSamples": len(rows),
        "preferVideoNativeLyrics": burned_votes > (len(rows) / 2),
    }


@router.post("/offset")
def save_automatic_offset(payload: OffsetSubmission):
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute(
        """INSERT INTO youtube_offset_votes
           (video_id, track_signature, offset_sec, has_burned_lyrics, created_at)
           VALUES (?, ?, ?, ?, ?)""",
        (
            payload.videoId.strip(),
            payload.trackSignature.strip(),
            round(payload.offsetSec, 3),
            1 if payload.hasBurnedLyrics else 0,
            datetime.utcnow().isoformat(),
        ),
    )
    conn.commit()
    conn.close()
    return get_automatic_offset(payload.videoId.strip())
