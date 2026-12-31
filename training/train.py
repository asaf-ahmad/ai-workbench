"""Fine-tune the local model on the user's own question/answer pairs (QLoRA, fits an 8 GB GPU).

Run:  <venv>\\Scripts\\python.exe train.py [--data DIR] [--base DIR] [--out DIR] [--epochs 2]
Input:  <data>/pairs.jsonl  from build-dataset.js  ({"q":..., "a":...} per line)
Output: <out>/adapter (LoRA weights), <out>/merged (full model for Ollama), <out>/eval.json
"""
import argparse, atexit, json, os, random, re, time

import torch
from datasets import Dataset
from peft import LoraConfig, PeftModel, get_peft_model, prepare_model_for_kbit_training
from transformers import (AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, Trainer,
                          TrainingArguments, DataCollatorForSeq2Seq)

ROOT = os.path.join(os.environ["LOCALAPPDATA"], "AIWorkbench-train")
ap = argparse.ArgumentParser()
ap.add_argument("--data", default=os.path.join(ROOT, "data"))
ap.add_argument("--base", default=os.path.join(ROOT, "base", "Qwen3-4B-Instruct-2507"))
ap.add_argument("--out", default=os.path.join(ROOT, "run"))
ap.add_argument("--epochs", type=float, default=2)
ap.add_argument("--max-len", type=int, default=768)
ap.add_argument("--limit", type=int, default=0, help="use only N pairs (smoke test)")
args = ap.parse_args()

# While this runs, AI Workbench's GPU guard moves local chat to the CPU instead of fighting for VRAM.
LOCK = os.path.join(ROOT, "training.lock")
with open(LOCK, "w") as f:
    f.write(str(os.getpid()))
atexit.register(lambda: os.path.exists(LOCK) and os.remove(LOCK))

SYSTEM = ("You are the user's private assistant running on their own laptop. You know their work, projects "
          "and documents. Answer plainly and specifically. If you are not sure, say so instead of guessing.")

NON_ANSWER = re.compile(r"\b(do(es)? not (specify|state|mention|provide|describe|indicate)|(is|are|was|were)? ?not "
                        r"(specified|stated|mentioned|provided|described|indicated|clear)|no (explicit|specific|details?|"
                        r"information)|the (excerpt|text|messages?) (does|do) not)\b", re.I)

# ---- data: dedupe, shuffle, hold out 5% for a before/after check ----
rows, seen = [], set()
with open(os.path.join(args.data, "pairs.jsonl"), encoding="utf-8") as f:
    for line in f:
        try:
            r = json.loads(line)
        except json.JSONDecodeError:
            continue
        key = re.sub(r"\W+", " ", r["q"].lower()).strip()
        # Drop non-answers ("You do not specify...") so the model doesn't learn to dodge questions.
        if NON_ANSWER.search(r["a"]):
            continue
        if key in seen:
            continue
        seen.add(key)
        rows.append(r)
random.seed(7)
random.shuffle(rows)
if args.limit:
    rows = rows[: args.limit]
n_eval = max(8, len(rows) // 20)
eval_rows, train_rows = rows[:n_eval], rows[n_eval:]
print(f"pairs: {len(rows)} unique -> train {len(train_rows)}, held out {len(eval_rows)}", flush=True)

tok = AutoTokenizer.from_pretrained(args.base)
if tok.pad_token is None:
    tok.pad_token = tok.eos_token


def encode(r):
    prompt = tok.apply_chat_template([{"role": "system", "content": SYSTEM}, {"role": "user", "content": r["q"]}],
                                     tokenize=False, add_generation_prompt=True)
    full = prompt + r["a"] + tok.eos_token
    p_ids = tok(prompt, add_special_tokens=False)["input_ids"]
    ids = tok(full, add_special_tokens=False)["input_ids"][: args.max_len]
    labels = [-100] * min(len(p_ids), len(ids)) + ids[len(p_ids):]  # learn only the answer
    return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels[: len(ids)]}


train_ds = Dataset.from_list(train_rows).map(encode, remove_columns=list(train_rows[0].keys()))
eval_ds = Dataset.from_list(eval_rows).map(encode, remove_columns=list(eval_rows[0].keys()))

# ---- model: 4-bit base + LoRA ----
bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
                         bnb_4bit_compute_dtype=torch.bfloat16)
model = AutoModelForCausalLM.from_pretrained(args.base, quantization_config=bnb, device_map={"": 0},
                                             dtype=torch.bfloat16, attn_implementation="sdpa", use_kernels=False)
model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
model = get_peft_model(model, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, task_type="CAUSAL_LM",
                                         target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                                                         "gate_proj", "up_proj", "down_proj"]))
model.print_trainable_parameters()


def answer(m, q, max_new=200):
    text = tok.apply_chat_template([{"role": "system", "content": SYSTEM}, {"role": "user", "content": q}],
                                   tokenize=False, add_generation_prompt=True)
    ids = tok(text, return_tensors="pt").to(m.device)
    with torch.no_grad():
        out = m.generate(**ids, max_new_tokens=max_new, do_sample=False)
    return tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True).strip()


probe = eval_rows[:6]
model.eval()
with model.disable_adapter():
    before = [answer(model, r["q"]) for r in probe]

t0 = time.time()
trainer = Trainer(
    model=model,
    train_dataset=train_ds,
    eval_dataset=eval_ds,
    data_collator=DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100),
    args=TrainingArguments(
        output_dir=os.path.join(args.out, "checkpoints"), num_train_epochs=args.epochs,
        per_device_train_batch_size=4, gradient_accumulation_steps=4, per_device_eval_batch_size=4,
        learning_rate=2e-4, lr_scheduler_type="cosine", warmup_steps=10, weight_decay=0.0,
        bf16=True, logging_steps=10, eval_strategy="epoch", save_strategy="no", report_to=[],
        gradient_checkpointing=True, optim="paged_adamw_8bit",
    ),
)
trainer.train()
metrics = trainer.evaluate()
print(f"training took {(time.time() - t0) / 60:.1f} min; held-out loss {metrics['eval_loss']:.3f}", flush=True)

model.eval()
after = [answer(model, r["q"]) for r in probe]
os.makedirs(args.out, exist_ok=True)
with open(os.path.join(args.out, "eval.json"), "w", encoding="utf-8") as f:
    json.dump({"eval_loss": metrics["eval_loss"], "train_pairs": len(train_rows), "examples": [
        {"q": r["q"], "expected": r["a"], "before": b, "after": a} for r, b, a in zip(probe, before, after)]},
        f, ensure_ascii=False, indent=1)
model.save_pretrained(os.path.join(args.out, "adapter"))

# ---- merge LoRA into a full-precision copy for Ollama ----
del model, trainer
torch.cuda.empty_cache()
base = AutoModelForCausalLM.from_pretrained(args.base, dtype=torch.bfloat16, device_map={"": "cpu"}, use_kernels=False)
merged = PeftModel.from_pretrained(base, os.path.join(args.out, "adapter")).merge_and_unload()
merged.save_pretrained(os.path.join(args.out, "merged"), safe_serialization=True)
tok.save_pretrained(os.path.join(args.out, "merged"))
print("saved", os.path.join(args.out, "merged"), flush=True)
