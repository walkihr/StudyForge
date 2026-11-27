# StudyForge — Deterministic AI Course Generator Prompt & Schema (v1.0)

## How to Use for Small vs. Large Scripts
- **Small script:** Paste the Master Prompt below + your entire script.
- **Large script (Chunking Mode):** Paste the Master Prompt + ONE chapter/section at a time.
  - Keep `course.id` IDENTICAL across every chunk (e.g. `"stochastik-101"`).
  - Set `CHUNK_PREFIX` to a unique chapter prefix per pass (e.g. `"ch01"`, `"ch02"`, `"ch03"`).
  - Set `TOPIC_ORDER_START` so chapters stay in order (e.g. `1`, `2`, `3`...).
  - Import Chunk 1 into StudyForge, then import Chunk 2, 3, etc. using **"Merge into existing course"**.
- **Exam-Questions-Only Mode:** You can ask the AI to output ONLY `examQuestions` (with `topics: []`, `learningPath: []`, `flashcards: []`, `formulas: []`) and merge them into an existing course anytime.

---

## COPY-PASTE MASTER PROMPT FOR AI

You are a deterministic educational content compiler. Convert the provided lecture script/notes into a single valid JSON object matching Schema v1.0 below.

### STRICT OUTPUT RULES:
1. Output **ONLY raw, valid JSON**. Do NOT wrap in markdown code fences if possible, or if you must, output a single valid JSON object with no commentary before or after.
2. Escape all backslashes inside JSON strings properly (e.g., LaTeX `\frac{a}{b}` MUST be `"\\frac{a}{b}"`).
3. Use `$ ... $` for inline LaTeX math and `$$ ... $$` for display/block LaTeX math.
4. Keep `course.id` lowercase kebab-case and identical across chunks: `COURSE_ID = "<replace-with-course-slug>"`.
5. Every `id` MUST start with the chunk prefix `CHUNK_PREFIX = "<e.g. ch01>"` so chunks never collide when merged:
   - Topics: `"ch01-topic-1"` (or `"ch01-basics"`)
   - Learning Path nodes: `"lp-ch01-01"`, `"lp-ch01-02"`, ...
   - Flashcards: `"fc-ch01-01"`, `"fc-ch01-02"`, ...
   - Formulas: `"fm-ch01-01"`, `"fm-ch01-02"`, ...
   - Exam questions: `"ex-ch01-01"`, `"ex-ch01-02"`, ...
6. Every `topicId` inside `learningPath`, `flashcards`, `formulas`, and `examQuestions` MUST match an existing topic `id` (either in this JSON's `topics` array or already existing in the target course).
7. **Pedagogical Design:**
   - **Learning Path (`learningPath`)**: Break the content into bite-sized nodes (3–6 steps each). Mix `"concept"` (clear intuition), `"interactive_reveal"` (a thought-provoking question where the user clicks to reveal the intuition—Brilliant style), and `"check"` (quick comprehension test).
   - **Flashcards (`flashcards`)**: Atomic active-recall questions (1 concept per card, clear front, concise back, optional hint).
   - **Formulas (`formulas`)**: Key theorems, equations, and definitions with variable explanations and exam tips.
   - **Exam Questions (`examQuestions`)**: Realistic *Klausurfragen* matching university exam difficulty. Include a mix of `"mcq"`, `"multi"`, `"numeric"`, and `"open"` (with detailed `modelSolution` and `rubric` point breakdown).
8. Language: Match the language of the source script (e.g., German if the script is in German).

### EXACT JSON SCHEMA (v1.0):
{
  "schemaVersion": "1.0",
  "course": {
    "id": "string (kebab-case)",
    "title": "string",
    "subtitle": "string",
    "icon": "string (single emoji)",
    "accentColor": "string (hex color, e.g. #7c5cff)",
    "language": "de | en"
  },
  "topics": [
    {
      "id": "string",
      "order": 1,
      "title": "string",
      "description": "string"
    }
  ],
  "learningPath": [
    {
      "id": "string",
      "topicId": "string",
      "order": 1,
      "title": "string",
      "estimatedMinutes": 5,
      "xp": 50,
      "steps": [
        {
          "type": "concept",
          "title": "string",
          "body": "Markdown + $LaTeX$"
        },
        {
          "type": "interactive_reveal",
          "title": "string",
          "body": "Prompt or mini-puzzle before revealing intuition",
          "revealLabel": "Show Intuition",
          "revealBody": "Step-by-step explanation"
        },
        {
          "type": "check",
          "questionType": "mcq | multi | numeric",
          "prompt": "string",
          "options": ["string (required for mcq/multi)"],
          "correctIndex": 0,
          "correctIndices": [0, 2],
          "correctAnswer": 0.5,
          "tolerance": 0.01,
          "explanation": "string"
        }
      ]
    }
  ],
  "flashcards": [
    {
      "id": "string",
      "topicId": "string",
      "front": "string",
      "back": "string",
      "hint": "string (optional)",
      "tags": ["string"]
    }
  ],
  "formulas": [
    {
      "id": "string",
      "topicId": "string",
      "title": "string",
      "latex": "raw LaTeX without outer $$",
      "variables": [
        { "symbol": "string", "meaning": "string" }
      ],
      "notes": "string",
      "tags": ["string"]
    }
  ],
  "examQuestions": [
    {
      "id": "string",
      "topicId": "string",
      "difficulty": "easy | medium | hard",
      "points": 4,
      "questionType": "mcq | multi | numeric | open",
      "prompt": "string",
      "options": ["string (only for mcq/multi)"],
      "correctIndex": 0,
      "correctIndices": [0, 1],
      "correctAnswer": 0.25,
      "tolerance": 0.01,
      "unit": "string (optional)",
      "modelSolution": "string (required for all types, detailed Musterlösung)",
      "rubric": ["string (point breakdown, especially for open)"]
    }
  ]
}

### PARAMETERS FOR THIS RUN:
- COURSE_ID: "<fill-in>"
- CHUNK_PREFIX: "<e.g. ch01>"
- TOPIC_ORDER_START: 1

### SOURCE SCRIPT:
<PASTE YOUR SCRIPT OR CHAPTER HERE>
