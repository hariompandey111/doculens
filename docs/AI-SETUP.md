# AI setup

**Tool:** Claude Code (VS Code extension), with Claude Opus 5.5 for planning and early code and
Claude Sonnet 5.5 for the rest.

[CLAUDE.md](../CLAUDE.md) records the rules and conventions for further work. It was written at the
end of the build from what had emerged, not in place from the start. The build was steered by the
brief and the prompts below.

## Main prompts

1. The take-home brief, with: *"We have done some AI related projects in [an earlier course
   folder]; you may take inspiration from there. Let me know if you can work on this one and
   propose a plan."*
2. *"Ask BYOK in the app itself. For now docker is fine, we can host it later. Local is fine as
   long as it can be deployed easily. I would suggest OpenRouter, and Google's newer models like
   neon/hydrogen."*
3. *"I need you to give me a plan and work step by step."*
4. *"Commit each step after verification."*
5. *"Commit all the steps until it's all done. Do not ask much, make right choices on your own."*

## Where the AI was wrong, and how it was caught

### The citation checker had holes while the UI promised "every statement has a source"

The first version of `rag/verify.ts` passed its tests, but exempted "structure" from citation far
too broadly. All of these reached the user unverified:

- `| Termination fee | None |`: any table row without a digit
- `## There is no termination fee`: any heading, and any line ending in a colon
- *"The documents do not mention a fee, so there is none."*
- *"There is no early termination fee [1]"*, citing a passage that sets a 25% fee

**Caught** by re-reading the checker in the hardening step with one question: how would a false
claim get past this? Each hole was written as a test, the tests were run and failed, then the code
was fixed (see "ways an unverified claim could slip through" in
[verify.test.ts](../apps/api/test/verify.test.ts)). The lesson: tests written alongside the code by
the same model check what it intended, not what it missed.

### Other mistakes, and what exposed them

| Mistake | Caught by |
|---|---|
| Ran ahead, writing about 30 files before anything was compiled or run | The developer stopped it and required a plan with a verified commit per step |
| Read "neon/hydrogen" as the Neon database | Checking OpenRouter's live model list: both are Gemini models |
| Uploads over 10 MB hung in the web proxy | Uploading a 21 MB file in a real browser |
| API logged "listening" and exited successfully when its port was taken | A restart that seemed to work while an old process kept serving |
| Text from a deleted document reappeared from the browser cache | The browser end-to-end run |
| Table continued on page 2 lost its column names | Reading the chunks produced from a sample PDF |
| Gave the query-rewrite call 200 tokens; the model spent all of them thinking and returned nothing, silently | The first real-model run. The fake model used in tests could not show it |
