"""
Shared health-assistant logic: symptom matching from the dataset, tips, and optional translation.
"""
from __future__ import annotations

import random
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
CSV_PATH = BASE_DIR / "dataset - Sheet1.csv"

_medical_keywords = {
    "fever": "It sounds like you may have a fever. Stay hydrated and consider seeing a doctor if symptoms persist.",
    "cough": "A persistent cough might be due to an infection or allergy. Try warm fluids and rest.",
    "headache": "Headaches can have many causes, including stress and dehydration. Consider resting and drinking water.",
    "migraine": "Migraines often need rest in a dark, quiet room. Hydrate, and talk to a clinician if attacks are frequent or severe.",
    "cold": "Common colds usually go away on their own. Stay warm, drink fluids, and get rest.",
    "nausea": "For mild nausea, try small sips of water, ginger tea, and rest. Seek care if vomiting is severe or persistent.",
    "vomit": "Stay hydrated with small sips; rest. See a doctor if it continues, you see blood, or you cannot keep fluids down.",
    "dizzy": "Dizziness has many causes — dehydration, low blood sugar, or ear issues. Sit down, hydrate, and get help if it’s sudden or severe.",
    "chest pain": "Chest pain can be serious. If pain is severe, spreads, or comes with shortness of breath, seek emergency care.",
    "shortness of breath": "Breathing difficulty needs attention — if it’s sudden or severe, seek emergency care; otherwise speak with a clinician soon.",
    "sore throat": "Warm salt-water gargles, fluids, and rest help. See a clinician if fever, rash, or trouble swallowing appears.",
    "rash": "Avoid scratching; note any new foods or products. Seek care if spreading quickly, with fever, or breathing issues.",
    "back pain": "Gentle movement, heat, and posture checks help many cases. See a professional if numbness, weakness, or injury is involved.",
    "stomach": "Mild stomach upset often improves with bland foods, smaller meals, and hydration. Persistent pain deserves medical review.",
    "diarrhea": "Hydrate with oral rehydration or water; eat lightly. See a clinician if it lasts days, has blood, or you feel very weak.",
    "constipation": "More fluids, fiber, and movement usually help. If it’s ongoing or painful, discuss with a clinician.",
    "anxiety": "Try slow breathing, grounding (5-4-3-2-1), and a short walk. Ongoing anxiety is worth discussing with a professional.",
    "depress": "Low mood matters — talk to someone you trust and consider professional support, especially if it lasts weeks or feels overwhelming.",
    "insomnia": "Keep a fixed wake time, dim screens before bed, and a wind-down routine. If sleep stays poor for weeks, ask a clinician.",
    "weight": "Sustainable change favors protein, vegetables, consistent meals, and daily movement — a dietitian can personalize this.",
    "acne": "Gentle cleanser, avoid picking, and non-comedogenic products help. A dermatologist can tailor treatment if it’s severe.",
    "allergy": "Avoid known triggers, consider air filters, and discuss antihistamines with a pharmacist or clinician for persistent symptoms.",
}

_health_tips = {
    "sleep": [
        "Try to get at least 7-8 hours of sleep each night.",
        "Establish a regular sleep routine to improve sleep quality.",
        "Avoid screens before bed to help your mind relax.",
    ],
    "energy": [
        "Make sure you're eating a balanced diet to maintain energy.",
        "Exercise regularly to boost your energy levels.",
        "Stay hydrated throughout the day to avoid fatigue.",
    ],
    "stress": [
        "Take short breaks throughout the day to reduce stress.",
        "Practice mindfulness or meditation to help manage stress.",
        "Engage in physical activity to reduce anxiety and stress.",
    ],
    "general": [
        "Drink plenty of water throughout the day.",
        "Get at least 30 minutes of exercise every day.",
        "Eat a balanced diet rich in fruits and vegetables.",
    ],
}

# Dataset embedding: intent + keyword layers run first; this gates semantic matches.
_EMBEDDING_MATCH_MIN = 0.40

_df: Any = None
_model: Any = None
_translator: Any = None


def _load_df() -> Any:
    global _df
    if _df is None:
        import pandas as pd

        _df = pd.read_csv(CSV_PATH)
    return _df


def get_model() -> Any:
    global _model
    if _model is None:
        from sentence_transformers import SentenceTransformer

        _model = SentenceTransformer("all-MiniLM-L6-v2")
    return _model


def get_translator() -> Any:
    global _translator
    if _translator is None:
        from googletrans import Translator

        _translator = Translator()
    return _translator


LANGUAGE_CODES = {
    "English": "en",
    "Hindi": "hi",
    "Gujarati": "gu",
    "Korean": "ko",
    "Turkish": "tr",
    "German": "de",
    "French": "fr",
    "Arabic": "ar",
    "Urdu": "ur",
    "Tamil": "ta",
    "Telugu": "te",
    "Chinese": "zh-CN",
    "Japanese": "ja",
}


# (phrases that must appear as substrings), list of full reply lines
_CHAT_INTENTS: list[tuple[tuple[str, ...], tuple[str, ...]]] = [
    (
        ("what should i eat", "what to eat", "healthy food", "meal idea", "eat for", "breakfast idea", "lunch idea", "dinner idea", "nutrition tip"),
        (
            "A simple plate: lean protein (eggs, fish, tofu, beans), vegetables or salad, and a whole grain or potato. Add fruit for fiber and vitamins.",
            "Aim for regular meals with protein + fiber — e.g. yogurt with oats and berries, or rice with vegetables and chicken or lentils.",
            "Hydrate first, then build meals around vegetables, protein, and whole grains; limit ultra-processed snacks if energy crashes often.",
        ),
    ),
    (
        ("lose weight", "weight loss", "burn fat", "slimming", "calorie"),
        (
            "Sustainable loss favors high protein, plenty of vegetables, consistent meal times, and daily walking — small deficits beat extreme diets.",
            "Track portions gently, prioritize sleep (short sleep raises cravings), and add steps you can keep every week.",
        ),
    ),
    (
        ("gain muscle", "build muscle", "bulk", "protein for muscle", "gym diet"),
        (
            "Spread protein across meals, train progressively, and sleep 7+ hours — recovery is when muscles adapt.",
            "Combine resistance training with enough calories and protein; a coach or dietitian can tune numbers to your body.",
        ),
    ),
    (
        ("tired", "fatigue", "exhausted", "no energy", "feel drained", "always sleepy"),
        (
            "Check sleep length and regularity, hydration, iron-rich foods if diet is low in them, and short movement breaks — fatigue has many causes.",
            "Try: consistent wake time, water, a 10-minute walk, and lighter caffeine after noon if sleep is messy.",
            "If tiredness lasts weeks with normal sleep, a clinician can check for deficiencies, thyroid issues, or other causes.",
        ),
    ),
    (
        ("sleep better", "can't sleep", "cannot sleep", "insomnia", "fall asleep", "sleep tips", "bedtime"),
        (
            "Keep the same wake time, dim light and screens an hour before bed, and use the bed mainly for sleep.",
            "Try a wind-down: warm shower, light reading, slow breathing (4 in / 6 out). Avoid heavy meals and alcohol right before bed.",
        ),
    ),
    (
        ("stress", "stressed", "overwhelmed", "burnout", "anxious", "anxiety", "panic", "worried"),
        (
            "Name one small next step, take three slow breaths, and move your body briefly — stress shrinks when action starts.",
            "Short walks, limits on news/social, and talking to someone you trust help. Persistent anxiety deserves professional support.",
        ),
    ),
    (
        ("sad", "depressed", "low mood", "feel empty", "hopeless", "lonely"),
        (
            "What you’re feeling matters. Small steps — daylight, one message to a friend, a short walk — can help; ongoing low mood is worth discussing with a professional.",
            "If you ever think of hurting yourself, contact local crisis lines or emergency services immediately — you don’t have to face it alone.",
        ),
    ),
    (
        ("headache", "head hurts", "migraine", "head pain"),
        (
            "Drink water, rest in a quiet space, and limit screen glare. See a clinician if sudden worst-ever headache, fever, stiff neck, or confusion.",
        ),
    ),
    (
        ("drink water", "hydration", "hydrate", "thirsty", "how much water"),
        (
            "Pale urine is a good sign; sip steadily through the day. Food counts too — soups, fruit, and vegetables add fluids.",
        ),
    ),
    (
        ("exercise", "workout", "gym", "running", "cardio", "steps goal"),
        (
            "Start where you are: brisk walking most days, plus 2 days of strength work if you can. Consistency beats intensity.",
            "Warm up, progress slowly, and prioritize form — rest days prevent injury and improve gains.",
        ),
    ),
    (
        ("motivation", "lazy", "procrastinate", "discipline", "can't start"),
        (
            "Shrink the task to two minutes — often starting is the hard part. Pair movement or work with music or a fixed time slot.",
        ),
    ),
    (
        ("cold", "flu", "fever", "sore throat", "runny nose", "congested"),
        (
            "Rest, fluids, and simple pain/fever relief as labeled. Seek care if breathing is hard, symptoms worsen fast, or high risk groups are involved.",
        ),
    ),
    (
        ("stomach", "nausea", "vomit", "diarrhea", "constipation", "bloating", "acid reflux", "heartburn"),
        (
            "Smaller meals, hydration, and avoiding triggers (spicy/greasy) help many gut issues. Persistent pain or blood needs medical attention.",
        ),
    ),
    (
        ("skin", "acne", "rash", "itchy", "dry skin"),
        (
            "Gentle cleanser, moisturizer, and sun protection are the basics. A clinician can help if rash spreads, hurts, or comes with fever.",
        ),
    ),
    (
        ("back pain", "neck pain", "posture", "sitting all day"),
        (
            "Change position hourly, gentle stretches, and supportive seating. Numbness, weakness, or injury after a fall needs prompt evaluation.",
        ),
    ),
    (
        ("what vitamins", "supplement", "vitamin d", "iron", "magnesium"),
        (
            "Food first; supplements fill gaps. Blood tests and a clinician or pharmacist can guide vitamin D, iron, or others — avoid mega-doses without advice.",
        ),
    ),
    (
        ("pregnant", "pregnancy", "breastfeeding"),
        (
            "Pregnancy and breastfeeding need individualized advice — please speak with your obstetric provider or midwife for diet and symptom questions.",
        ),
    ),
]


def _intent_based_reply(q: str) -> str | None:
    for phrases, replies in _CHAT_INTENTS:
        if any(p in q for p in phrases):
            return random.choice(replies)
    return None


def _keyword_symptom_reply(user_text: str) -> str | None:
    low = user_text.lower()
    # Longer / more specific keywords first
    for keyword, response in sorted(_medical_keywords.items(), key=lambda x: -len(x[0])):
        if keyword in low:
            return response
    return None


def _embedding_dataset_reply(user_input: str) -> str | None:
    """Use disease–cure embeddings only when similarity is strong enough."""
    from sentence_transformers import util

    df = _load_df()
    model = get_model()
    user_input_embedding = model.encode(user_input, convert_to_tensor=True)
    disease_embeddings = model.encode(df["disease"].tolist(), convert_to_tensor=True)
    similarities = util.pytorch_cos_sim(user_input_embedding, disease_embeddings)[0]
    best_match_idx = similarities.argmax().item()
    best_match_score = similarities[best_match_idx].item()

    if best_match_score < _EMBEDDING_MATCH_MIN:
        return None
    return str(df.iloc[best_match_idx]["cure"])


def _general_chat_fallback() -> str:
    return random.choice(
        (
            "I’m not sure I understood — try rephrasing with a symptom or goal (sleep, food, stress, exercise). "
            "For anything severe or sudden (chest pain, trouble breathing, stroke signs), seek emergency care.",
            "You could ask about sleep habits, hydration, balanced meals, or stress — I’ll give practical wellness ideas. "
            "Persistent or serious symptoms belong with a clinician.",
            "I can help with everyday wellness tips. What’s your main concern today — energy, sleep, mood, or something physical?",
        )
    )


def smart_assistant_reply(user_input: str) -> str:
    """
    Single entry for chat: intent phrases first, then keyword symptoms, then dataset embedding.
    """
    q = (user_input or "").strip().lower()
    if len(q) < 2:
        return "Ask me something specific — e.g. “I feel tired”, “what should I eat?”, or “how can I sleep better?”"

    hit = _intent_based_reply(q)
    if hit:
        return hit

    hit = _keyword_symptom_reply(user_input)
    if hit:
        return hit

    try:
        hit = _embedding_dataset_reply(user_input)
        if hit:
            return hit
    except Exception:
        pass

    return _general_chat_fallback()


def get_personalized_health_tip(user_input: str) -> str:
    return smart_assistant_reply(user_input)


def find_best_cure(user_input: str) -> str:
    return smart_assistant_reply(user_input)


def translate_text(text: str, dest_language: str = "en") -> str:
    if dest_language == "en" or not text:
        return text
    translator = get_translator()
    return translator.translate(text, dest=dest_language).text


# --- Daily wellness score (lightweight; no ML) ---

MOOD_SCORES = {
    "great": 100.0,
    "ok": 78.0,
    "low": 52.0,
    "anxious": 48.0,
}


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def _sleep_component(hours: float) -> float:
    """Peak around 7.5–8.5h, taper outside."""
    if hours <= 0:
        return 0.0
    if hours < 4:
        return 25.0 + hours * 5
    if hours < 7:
        return 40.0 + (hours - 4) * 15
    if hours <= 9:
        return 100.0
    if hours <= 11:
        return 100.0 - (hours - 9) * 20
    return _clamp(60.0 - (hours - 11) * 10, 0.0, 60.0)


def _water_component(glasses: float) -> float:
    target = 8.0
    if glasses <= 0:
        return 0.0
    ratio = glasses / target
    if ratio >= 1.0:
        return 100.0
    return _clamp(ratio * 100.0, 0.0, 99.0)


def _steps_component(steps: int) -> float:
    if steps <= 0:
        return 15.0
    if steps < 3000:
        return 30.0 + steps / 3000.0 * 30.0
    if steps < 6000:
        return 60.0 + (steps - 3000) / 3000.0 * 25.0
    if steps < 10000:
        return 85.0 + (steps - 6000) / 4000.0 * 15.0
    return 100.0


def compute_daily_health_score(
    sleep_hours: float,
    water_glasses: float,
    steps: int,
    mood: str | None,
) -> int:
    s = _sleep_component(sleep_hours)
    w = _water_component(water_glasses)
    st = _steps_component(steps)
    m = MOOD_SCORES.get(mood or "", 70.0)
    raw = s * 0.30 + w * 0.25 + st * 0.25 + m * 0.20
    return int(round(_clamp(raw, 0.0, 100.0)))


def score_band(score: int) -> tuple[str, str]:
    if score >= 80:
        return "good", "Good"
    if score >= 50:
        return "moderate", "Moderate"
    return "poor", "Poor"


def build_smart_suggestions(
    sleep_hours: float,
    water_glasses: float,
    steps: int,
    mood: str | None,
) -> list[str]:
    tips: list[str] = []
    if sleep_hours < 6.5:
        tips.append("Sleep more — aim for about 7–9 hours when you can.")
    elif sleep_hours > 10:
        tips.append("If you often sleep very long, try a consistent wake time.")

    if water_glasses < 6:
        tips.append("Drink more water — small sips through the day help.")
    elif water_glasses < 8:
        tips.append("You’re close to your water goal — one more glass could do it.")

    if steps < 4000:
        tips.append("Walk more — even a 10-minute stroll boosts energy.")
    elif steps < 8000:
        tips.append("Nice movement — a bit more walking would strengthen your score.")

    if mood == "low":
        tips.append("Low mood days happen — try daylight, a short walk, or talking to someone you trust.")
    elif mood == "anxious":
        tips.append("For anxious moments: slow breathing (4 in, 4 hold, 6 out) for a minute or two.")

    if not tips:
        tips.append("Solid day — keep the rhythm tomorrow.")
    return tips[:6]


def weather_suggestions_celsius(temp_c: float | None) -> list[str]:
    if temp_c is None:
        return []
    out: list[str] = []
    if temp_c >= 28:
        out.append("It’s hot — drink a bit more water and seek shade when outdoors.")
    elif temp_c >= 22:
        out.append("Warm out — keep water handy if you’re moving around.")
    elif temp_c <= 5:
        out.append("It’s cold — stay warm in layers and protect hands and ears outside.")
    elif temp_c <= 12:
        out.append("Cool weather — a light layer helps you stay comfortable.")
    return out


def time_based_suggestions(local_hour: int | None) -> list[str]:
    """One contextual tip based on time of day (client should send local hour 0–23)."""
    if local_hour is None:
        return []
    h = int(local_hour) % 24
    if 5 <= h < 10:
        return ["Morning — eat breakfast and get a few minutes of daylight if you can."]
    if 10 <= h < 14:
        return ["Midday — stand, stretch, or take a short walk between tasks."]
    if 14 <= h < 18:
        return ["Afternoon — hydrate and choose a light snack if energy dips."]
    if 18 <= h < 22:
        return ["Evening — wind down screens early to sleep easier tonight."]
    return ["Night — aim for a consistent bedtime so tomorrow starts easier."]


def personalized_mode_suggestions(
    mode: str,
    sleep_hours: float,
    water_glasses: float,
    steps: int,
    mood: str | None,
) -> list[str]:
    """Student / fitness / weight_loss — layered on top of general smart tips."""
    tips: list[str] = []
    m = (mode or "general").lower()
    if m == "student":
        if sleep_hours < 7:
            tips.append("Student mode: a steady sleep schedule helps memory and focus.")
        if steps < 4000:
            tips.append("Student mode: short walks between study blocks reduce mental fatigue.")
        if mood in ("low", "anxious"):
            tips.append("Student mode: try the 25/5 technique — focus 25 min, then a 5 min break.")
    elif m == "fitness":
        if water_glasses < 7:
            tips.append("Fitness mode: extra water supports recovery and performance.")
        if steps < 8000:
            tips.append("Fitness mode: add easy steps — a second walk or stairs add up.")
        if sleep_hours < 7:
            tips.append("Fitness mode: sleep is when muscles and mood recover — protect it.")
    elif m == "weight_loss":
        if steps < 6000:
            tips.append("Weight loss mode: consistent daily movement matters more than intensity.")
        if water_glasses < 7:
            tips.append("Weight loss mode: water before meals can help appetite awareness.")
        if sleep_hours < 7:
            tips.append("Weight loss mode: short sleep can increase cravings — prioritize rest.")
    if not tips and m in ("student", "fitness", "weight_loss"):
        tips.append("Keep logging — small daily habits compound in this mode.")
    return tips[:4]


def build_wellness_suggestion_list(
    sleep_hours: float,
    water_glasses: float,
    steps: int,
    mood: str | None,
    temperature_c: float | None = None,
    mode: str = "general",
    local_hour: int | None = None,
) -> list[str]:
    """Smart + mode + time + weather; dedupe order preserved by caller."""
    out: list[str] = []
    out.extend(
        build_smart_suggestions(sleep_hours, water_glasses, steps, mood)
    )
    out.extend(personalized_mode_suggestions(mode, sleep_hours, water_glasses, steps, mood))
    out.extend(time_based_suggestions(local_hour))
    out.extend(weather_suggestions_celsius(temperature_c))
    return out
