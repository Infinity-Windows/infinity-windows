#!/usr/bin/env python3
"""Unit tests for the edge-function secret enumerator.

    python3 scripts/test_function_secrets.py

Stdlib only. Most cases build a throwaway supabase/functions tree so the rules
are tested in isolation, and the last group asserts the answers this repo's real
functions produce — because the point of deriving them from source is that the
derivation is right, and a subtly wrong answer here is worse than no check at
all. It would send an owner off to set a secret a function never reads.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import function_secrets as fs


class Tree:
    """A throwaway supabase/functions directory."""

    def __init__(self, root: Path):
        self.root = root

    def shared(self, name: str, src: str) -> None:
        d = self.root / "_shared"
        d.mkdir(exist_ok=True)
        (d / name).write_text(src)

    def function(self, name: str, src: str) -> None:
        d = self.root / name
        d.mkdir(exist_ok=True)
        (d / "index.ts").write_text(src)

    def requirements(self, name: str) -> dict:
        return fs.requirements_for(name, str(self.root))


class FunctionSecretsTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tree = Tree(Path(self._tmp.name))
        fs._MODULE_CACHE.clear()

    def tearDown(self):
        fs._MODULE_CACHE.clear()
        self._tmp.cleanup()

    # --- reading a var directly ---------------------------------------------

    def test_empty_string_fallback_means_required(self):
        self.tree.function("f", 'const K = Deno.env.get("MY_KEY") ?? "";')
        self.assertEqual(self.tree.requirements("f")["required"], ["MY_KEY"])

    def test_a_real_default_means_optional(self):
        self.tree.function("f", 'const M = Deno.env.get("MY_MODEL") ?? "sonnet";')
        r = self.tree.requirements("f")
        self.assertEqual(r["required"], [])
        self.assertEqual(r["optional"], ["MY_MODEL"])

    def test_no_fallback_at_all_means_required(self):
        self.tree.function("f", 'const K = Deno.env.get("MY_KEY");')
        self.assertEqual(self.tree.requirements("f")["required"], ["MY_KEY"])

    def test_a_multiline_binding_is_still_found(self):
        self.tree.function(
            "f", 'const LONG_NAME =\n  Deno.env.get("MY_KEY") ?? "";',
        )
        self.assertEqual(self.tree.requirements("f")["required"], ["MY_KEY"])

    def test_platform_provided_vars_are_never_required(self):
        self.tree.function(
            "f",
            'const U = Deno.env.get("SUPABASE_URL") ?? "";\n'
            'const S = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";\n'
            'const A = Deno.env.get("SUPABASE_ANON_KEY") ?? "";',
        )
        r = self.tree.requirements("f")
        self.assertEqual(r["required"], [])
        self.assertEqual(r["optional"], [])

    def test_a_commented_out_read_does_not_count(self):
        self.tree.function(
            "f", '// const K = Deno.env.get("MY_KEY") ?? "";\nconst x = 1;',
        )
        self.assertEqual(self.tree.requirements("f")["required"], [])

    # --- the guard demotion --------------------------------------------------

    def test_a_truthiness_guard_demotes_a_var_to_optional(self):
        """The `ask` pattern: feature-detect, degrade, do not break."""
        self.tree.shared(
            "openai.ts",
            'export const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";\n'
            "export function requireOpenAI() { if (!OPENAI_API_KEY) throw 1; }\n"
            "export function embed() { const k = requireOpenAI(); return k; }",
        )
        self.tree.function(
            "f",
            'import { embed } from "../_shared/openai.ts";\n'
            'if (Deno.env.get("OPENAI_API_KEY")) { embed(); }',
        )
        r = self.tree.requirements("f")
        self.assertEqual(r["required"], [])
        self.assertIn("OPENAI_API_KEY", r["optional"])

    def test_a_guard_in_a_shared_module_makes_the_var_optional_for_importers(self):
        """The withSentry shape: one helper feature-detects for everybody.

        A module that every function wraps itself in is doing the feature
        detection on their behalf. The census has to name the variable — an
        owner asking what this project can be configured with should see it —
        without anyone hand-maintaining a list of such names in the enumerator.
        """
        self.tree.shared(
            "sentry.ts",
            'export function on() { if (Deno.env.get("SENTRY_DSN")) return true; '
            "return false; }\n"
            "export function withSentry(h) { return h; }\n",
        )
        self.tree.function(
            "f",
            'import { withSentry } from "../_shared/sentry.ts";\n'
            "Deno.serve(withSentry(() => new Response()));",
        )
        r = self.tree.requirements("f")
        self.assertEqual(r["required"], [])
        self.assertEqual(r["optional"], ["SENTRY_DSN"])

    def test_a_shared_guard_never_demotes_something_really_required(self):
        """The asymmetry, pinned: adding to optional must not empty required.

        A function that genuinely needs a key and also imports a module that
        feature-detects the SAME key still needs it. Getting this backwards
        would turn the secret gate off for a real dependency.
        """
        self.tree.shared(
            "probe.ts",
            'export function on() { if (Deno.env.get("MY_KEY")) return true; '
            "return false; }\n",
        )
        self.tree.function(
            "f",
            'import { on } from "../_shared/probe.ts";\n'
            'const K = Deno.env.get("MY_KEY") ?? "";\n'
            "on(); console.log(K);",
        )
        r = self.tree.requirements("f")
        self.assertEqual(r["required"], ["MY_KEY"])
        self.assertNotIn("MY_KEY", r["optional"])

    # --- reachability through a shared module -------------------------------

    def _openai_module(self):
        self.tree.shared(
            "openai.ts",
            'export const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";\n'
            "export function requireOpenAI(): string {\n"
            '  if (!OPENAI_API_KEY) throw new Error("no key");\n'
            "  return OPENAI_API_KEY;\n"
            "}\n"
            "export function chatJson() { const k = requireOpenAI(); return k; }\n"
            "export function corsHeaders() { return {}; }\n"
            "export function jsonResponse() { return new Response(); }\n",
        )

    def test_importing_a_gated_helper_requires_the_secret(self):
        self._openai_module()
        self.tree.function(
            "f", 'import { chatJson } from "../_shared/openai.ts";\nchatJson();',
        )
        self.assertEqual(self.tree.requirements("f")["required"], ["OPENAI_API_KEY"])

    def test_importing_an_ungated_helper_requires_nothing(self):
        """The precision that matters: jsonResponse is not an OpenAI call.

        Treating any import from openai.ts as needing an OpenAI key would tell
        an owner that send-push and vault-config need one. They do not, and a
        check that cries wolf gets ignored.
        """
        self._openai_module()
        self.tree.function(
            "f",
            'import { corsHeaders, jsonResponse } from "../_shared/openai.ts";\n'
            "corsHeaders(); jsonResponse();",
        )
        self.assertEqual(self.tree.requirements("f")["required"], [])

    def test_reachability_follows_more_than_one_hop(self):
        """chatJson -> requireOpenAI -> OPENAI_API_KEY is two hops."""
        self._openai_module()
        self.tree.shared(
            "wrapper.ts",
            'import { chatJson } from "./openai.ts";\n'
            "export function outer() { return chatJson(); }\n",
        )
        self.tree.function(
            "f", 'import { outer } from "../_shared/wrapper.ts";\nouter();',
        )
        self.assertEqual(self.tree.requirements("f")["required"], ["OPENAI_API_KEY"])

    def test_importing_the_constant_itself_requires_it(self):
        self._openai_module()
        self.tree.function(
            "f",
            'import { OPENAI_API_KEY } from "../_shared/openai.ts";\n'
            "console.log(OPENAI_API_KEY.length);",
        )
        self.assertEqual(self.tree.requirements("f")["required"], ["OPENAI_API_KEY"])

    def test_remote_imports_are_ignored(self):
        self.tree.function(
            "f",
            'import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";\n'
            'import webpush from "npm:web-push@3.6.7";\n',
        )
        self.assertEqual(self.tree.requirements("f")["required"], [])

    # --- discovery ----------------------------------------------------------

    def test_shared_is_not_treated_as_a_deployable_function(self):
        self._openai_module()
        self.tree.function("real", "const x = 1;")
        self.assertEqual(fs.function_names(str(self.tree.root)), ["real"])

    def test_a_directory_with_no_index_is_not_a_function(self):
        (self.tree.root / "notafunction").mkdir()
        self.tree.function("real", "const x = 1;")
        self.assertEqual(fs.function_names(str(self.tree.root)), ["real"])

    # --- helpers used by the shell wrapper ----------------------------------

    def test_needing_lists_every_function_that_requires_a_var(self):
        reqs = {
            "a": {"required": ["K"], "optional": []},
            "b": {"required": ["K", "J"], "optional": []},
            "c": {"required": [], "optional": ["K"]},
        }
        self.assertEqual(fs.needing(reqs, "K"), ["a", "b"])
        self.assertEqual(fs.needing(reqs, "J"), ["b"])

    def test_required_union_is_sorted_and_deduplicated(self):
        reqs = {
            "a": {"required": ["K", "J"], "optional": []},
            "b": {"required": ["J"], "optional": []},
        }
        self.assertEqual(fs.required_union(reqs), ["J", "K"])

    # --- against the real functions in this repo ----------------------------

    def test_every_real_function_is_covered(self):
        names = fs.function_names()
        # 20: +still-on-the-job-sweep, the evening "are you really still on the
        # job?" push (Wave K, K2). Like summon-warning-sweep it is a cron
        # target on the VAPID pair and introduces no new secret.
        # 21: +pipeline-sweep, the 7 AM "this job is not ready" push (Wave J,
        # J4). Third of the same shape — cron target, VAPID pair, no new
        # secret — so the ANTHROPIC headline sentence below is unmoved.
        # 23: +gc-link and +send-email, the GC handshake (Wave H, H2). gc-link
        # runs on the VAPID pair it shares with every other pusher, and every
        # one of send-email's secrets is OPTIONAL — RESEND_API_KEY and, since
        # the per-brand senders landed (2026-09-04), all three of EMAIL_FROM,
        # EMAIL_FROM_STG and EMAIL_FROM_FORGE — so none appears in the required
        # union and the ANTHROPIC headline sentence in
        # verify-function-secrets.test.sh is unmoved again.
        # Still 23 with crash monitoring (2026-09-05): withSentry adds no
        # function and no required secret — SENTRY_DSN is optional for all 23
        # (test_the_crash_monitor_is_optional_for_every_function), so the
        # headline sentence does not move a third time.
        # Connected publication adds one worker, reusing the existing VAPID keys.
        # Description dictation reuses the existing OpenAI transcription key.
        # Lesson delivery (hex-portal-review) reuses HEX_PORTAL_SITES_TOKEN.
        # 32: +review-cad-opening, the Unit Builder's drawing match. It reuses
        # the existing OpenAI key, so no new required secret.
        # 34: +sms-inbound and phone-link (R2 by text). Their Twilio secrets
        # are read when a request arrives, so neither adds a required one.
        self.assertEqual(len(names), 34)
        self.assertIn("crew-reminder-sweep", names)
        self.assertIn("deliver-workflow-notices", names)
        self.assertIn("ask", names)
        self.assertIn("studio-assist", names)
        # Creates accounts on the service-role key, and needs no secret of its
        # own: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are platform-provided.
        self.assertIn("approve-access-request", names)
        # Same deal for crew invites: both run on the platform-provided service
        # role and introduce no new secret to sync.
        self.assertIn("manage-crew-access", names)
        self.assertIn("redeem-crew-invite", names)
        self.assertNotIn("_shared", names)

    def test_send_email_needs_no_secret_the_owner_has_not_set(self):
        """The whole point of the optional-guard pattern, pinned.

        A deploy must not fail because the owner has not added a Resend key
        yet. Every one of this function's secrets is read behind
        `if (Deno.env.get(...))`, which this parser reads as feature detection
        — so none is REQUIRED, the secret gate stays green, and the function
        answers "email is not configured" until somebody sets the key.
        """
        r = fs.requirements_for("send-email")
        self.assertEqual(r["required"], [])
        self.assertIn("RESEND_API_KEY", r["optional"])
        self.assertIn("EMAIL_FROM", r["optional"])

    def test_the_per_brand_sender_addresses_are_optional_and_never_required(self):
        """Two addresses the owner may never set, and a deploy that must not care.

        STG-branded jobs mail from EMAIL_FROM_STG and Forge-branded jobs from
        EMAIL_FROM_FORGE, each falling back to EMAIL_FROM and then to a
        built-in address. Every step of that chain has a working answer, so a
        project with none of them set sends mail exactly as it did before —
        and putting either name in the required union would fail the deploy
        secret gate over configuration nobody has to provide.
        """
        r = fs.requirements_for("send-email")
        for var in ("EMAIL_FROM_STG", "EMAIL_FROM_FORGE"):
            self.assertIn(var, r["optional"])
            self.assertNotIn(var, r["required"])
        # And they must not reach the union any other function is checked
        # against, which is what the deploy actually gates on.
        union = fs.required_union(fs.all_requirements())
        self.assertNotIn("EMAIL_FROM_STG", union)
        self.assertNotIn("EMAIL_FROM_FORGE", union)
        self.assertNotIn("EMAIL_FROM", union)

    def test_gc_link_rides_the_push_pair_and_adds_no_secret(self):
        # It pushes the office when a GC answers, so it needs what every other
        # pusher needs and nothing else. A new secret here would have moved the
        # census sentence for no gain.
        r = fs.requirements_for("gc-link")
        self.assertIn("VAPID_PUBLIC_KEY", r["required"])
        self.assertIn("VAPID_PRIVATE_KEY", r["required"])
        self.assertNotIn("RESEND_API_KEY", r["required"])

    def test_ask_needs_anthropic_and_treats_openai_as_optional(self):
        r = fs.requirements_for("ask")
        self.assertIn("ANTHROPIC_API_KEY", r["required"])
        # ask guards its RAG step on the key and answers from live data without
        # it, so a missing OpenAI key degrades Ask Forge rather than breaking it.
        self.assertNotIn("OPENAI_API_KEY", r["required"])
        self.assertIn("OPENAI_API_KEY", r["optional"])

    def test_studio_assist_needs_only_anthropic(self):
        """It imports buildAnthropicMessages from knowledge.ts but not embed,

        so — unlike ask — it never becomes dependent on OPENAI_API_KEY at
        all: there's no RAG step here to guard.
        """
        r = fs.requirements_for("studio-assist")
        self.assertEqual(r["required"], ["ANTHROPIC_API_KEY"])
        # SENTRY_DSN is the one optional every function now carries: they all
        # wrap their handler in _shared/sentry.ts's withSentry, and that module
        # feature-detects the DSN. Optional, so no deploy can fail over it.
        self.assertEqual(r["optional"], ["SENTRY_DSN"])

    def test_the_crash_monitor_is_optional_for_every_function(self):
        """The rule the whole monitoring feature rests on.

        Every function wraps its handler in withSentry, so every function knows
        about SENTRY_DSN. If any one of them ever counted it as REQUIRED, the
        backend deploy would go red on a project where nobody has created a
        Sentry account — which is the state this ships in and may stay in
        forever. So: named everywhere, required nowhere.
        """
        reqs = fs.all_requirements()
        for name, r in reqs.items():
            self.assertIn("SENTRY_DSN", r["optional"], name)
            self.assertNotIn("SENTRY_DSN", r["required"], name)
        self.assertNotIn("SENTRY_DSN", fs.required_union(reqs))

    def test_send_push_needs_the_vapid_pair_and_no_ai_key(self):
        r = fs.requirements_for("send-push")
        self.assertEqual(
            r["required"], ["VAPID_PRIVATE_KEY", "VAPID_PUBLIC_KEY"],
        )
        self.assertIn("VAPID_SUBJECT", r["optional"])

    def test_extract_specs_needs_anthropic_but_not_openai(self):
        """It imports only corsHeaders/jsonResponse from the OpenAI module."""
        r = fs.requirements_for("extract-specs")
        self.assertEqual(r["required"], ["ANTHROPIC_API_KEY"])

    def test_vault_config_needs_no_secret_of_its_own(self):
        self.assertEqual(fs.requirements_for("vault-config")["required"], [])

    def test_transcribe_needs_both_providers(self):
        """The one function that genuinely needs two AI accounts.

        Whisper (OpenAI) turns the audio into words; Claude sorts those words
        into topic fields and reads the job photos alongside them.
        """
        self.assertEqual(
            fs.requirements_for("transcribe-install-memo")["required"],
            ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"],
        )

    def test_text_generation_needs_no_openai_key(self):
        """The point of consolidating text generation onto Claude.

        These three write words and nothing else, so an OpenAI outage or a
        cancelled OpenAI account must not be able to stop them.
        """
        for name in ("extract-schedule", "generate-howto", "synthesize-type-tips"):
            r = fs.requirements_for(name)
            self.assertEqual(r["required"], ["ANTHROPIC_API_KEY"], name)
            self.assertNotIn("OPENAI_API_KEY", r["required"], name)

    def test_toolbox_talks_treat_the_image_key_as_optional(self):
        """Claude writes the talk; OpenAI only draws the diagram.

        Without an OpenAI key the talk still ships, with described placeholders
        where the pictures would be, so the key must not be judged required.
        """
        r = fs.requirements_for("generate-toolbox-talk")
        self.assertEqual(r["required"], ["ANTHROPIC_API_KEY"])
        self.assertIn("OPENAI_API_KEY", r["optional"])

    def test_audio_embeddings_and_qc_vision_require_openai(self):
        reqs = fs.all_requirements()
        self.assertEqual(
            fs.needing(reqs, "OPENAI_API_KEY"),
            ["ingest-knowledge", "live-ask-expiry", "live-ask-session", "review-cad-opening", "review-qc-photo", "transcribe-description", "transcribe-install-memo"],
        )

    def test_the_repo_wide_required_set_is_exactly_these_five(self):
        """A change here should be a deliberate one, so pin the whole set."""
        self.assertEqual(
            fs.required_union(fs.all_requirements()),
            [
                "ANTHROPIC_API_KEY",
                "HEX_PORTAL_SITES_TOKEN",
                "OPENAI_API_KEY",
                "VAPID_PRIVATE_KEY",
                "VAPID_PUBLIC_KEY",
            ],
        )

    def test_no_platform_var_leaks_into_the_required_set(self):
        for name, r in fs.all_requirements().items():
            for var in r["required"]:
                self.assertNotIn(var, fs.PLATFORM_PROVIDED, "%s: %s" % (name, var))

    def test_the_report_names_the_functions_behind_each_secret(self):
        text = fs.render(fs.all_requirements())
        self.assertIn("ANTHROPIC_API_KEY", text)
        self.assertIn("ask", text)
        self.assertIn("send-push", text)


class PlainEnglishNames(unittest.TestCase):
    """The failure message is read by someone who is not an engineer.

    A label is the only part of this tool that cannot be derived from source, so it
    is the only part that can rot. These tests are the thing that stops it: adding
    a function without a label fails CI instead of shipping a message that tells
    the owner "extract-specs is broken", which is not English.
    """

    def test_every_function_has_a_plain_english_name(self):
        for name in fs.function_names():
            self.assertIn(
                name,
                fs.FEATURE_NAMES,
                "add %r to FEATURE_NAMES in scripts/function_secrets.py so the "
                "failure message can name it in English" % name,
            )

    def test_no_label_names_a_function_that_no_longer_exists(self):
        existing = set(fs.function_names())
        for name in fs.FEATURE_NAMES:
            self.assertIn(name, existing, "%s was deleted; drop its label" % name)

    def test_labels_stay_short_enough_for_a_one_line_headline(self):
        for name, label in fs.FEATURE_NAMES.items():
            self.assertLessEqual(len(label), 40, "%s: %r is too long" % (name, label))

    def test_no_label_contains_the_list_separator(self):
        """features_needing joins on '|', so a label containing one would split."""
        for name, label in fs.FEATURE_NAMES.items():
            self.assertNotIn("|", label, name)

    def test_no_label_is_just_the_directory_name(self):
        for name, label in fs.FEATURE_NAMES.items():
            self.assertNotEqual(name, label, "%s needs a real English name" % name)

    def test_the_anthropic_headline_names_every_writing_feature(self):
        """What the owner reads if the Anthropic key is ever missing.

        Now that all of the app's writing is on Claude, this one key is the
        difference between the app working and the app doing nothing useful, so
        the headline has to name every feature that would go dark.
        """
        got = fs.features_needing(fs.all_requirements(), "ANTHROPIC_API_KEY")
        self.assertEqual(
            got,
            "Ask Forge|placing windows on the plan|reading receipts|"
            "reading delivery schedules|plan-set reading|how-to guides|"
            "toolbox talks|texting Forge|the Model Studio AI assistant|"
            "video summaries and quizzes|window-type tips|install voice memos",
        )

    def test_the_openai_headline_names_specialized_features(self):
        got = fs.features_needing(fs.all_requirements(), "OPENAI_API_KEY")
        self.assertEqual(got, "adding documents to the brain|ending expired live Ask calls|live spoken Ask|matching openings to drawings|reviewing install photos|dictating descriptions|install voice memos")

    def test_an_unknown_function_falls_back_to_its_directory_name(self):
        self.assertEqual(fs.feature_name("not-a-function"), "not-a-function")


if __name__ == "__main__":
    unittest.main(verbosity=2)
