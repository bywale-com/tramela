# Tramela

**Agent-native generative video production.**

Tramela is a distinct Omcoda product, conceived to make common video-generation capabilities substantially more economical and accessible to both people and their AI assistants.

> Founding context — 20 December 2026. This document explains the origin, vision, commercial thesis, and current state of the investigation. It is not a PRD, implementation specification, roadmap, or claim that the product already exists.

## Origin

Tramela originated from observing the production workflow of an independent creator who makes short-form, AI-generated dramas. The creator uses established video-generation services to produce new scenes, replace characters in existing footage, and transfer performances between characters.

The initial investigation led to Tessera: a general-purpose platform for delegated computer work. Tessera demonstrated how an agent could operate a third-party video editor, prepare media, preserve production decisions, recover work across computer sessions, and collect results. The investigation also revealed that browser automation does not itself fundamentally improve the price of the underlying video generation.

Tramela is the next, separate undertaking. Rather than automating the operation of another video platform, it proposes to own the video-production interface and procure the underlying generation capability directly.

The purpose is not to train a foundational video model. It is to investigate whether existing commercial models, direct inference providers, and potentially self-hosted models can power a competitive video-production product.

## Client zero and the initial market

Client zero is the creator whose actual production workflow inspired the initiative. The product begins with that workflow, not a hypothetical general-purpose creative suite.

The commercial hypothesis is that other active creators doing comparable work already incur recurring generation costs and may value a more economical alternative that preserves the capabilities they depend on.

The initial market is therefore existing video creators with repeated demand, rather than people who need to be persuaded to start generating video. The size of the reachable audience, actual purchasing behaviour, willingness to switch and realised savings remain to be established.

## The product

Tramela initially concerns exactly three primary generation capabilities:

| Capability | Intended outcome |
| --- | --- |
| **Object Swap** | Replace one or more specified characters in source footage while preserving the intended elements of the original scene. The initial scope is character replacement; arbitrary object replacement is not presumed. |
| **Motion Transfer** | Animate a reference character using the performance, timing and movement of source footage. |
| **Prompt-Based Drama Generation** | Generate short dramatic scenes from instructions, with character or scene references and audio where the selected model supports them. |

Duration, resolution, aspect ratio, audio, reference assets, target character selection and model-specific parameters are controls within those capabilities. They are not separate primary products.

Character consistency, scene continuity, preservation instructions and repeatable production decisions matter because the creator often produces sequences of related scenes rather than isolated clips.

The intent is to support these real production workloads well; not to replicate the full feature catalogue of an incumbent video service.

## Agent-native by design

Tramela is a production environment that both humans and agents can operate.

- **Manual interface:** a creator can configure generations, manage inputs, initiate work, inspect progress and retrieve results directly.
- **Native MCP:** compatible assistants, including personal assistants such as Dots and Travis, can work with the same generation capabilities using structured tools.
- **Delegated computer work:** Tessera's fleet can operate Tramela through its user interface when appropriate, just as it can operate other platforms.
- **Public developer API:** a possible later surface; not a launch commitment. This is distinct from the upstream provider APIs Tramela uses to fulfil generations.

These are access routes into one product. A generation initiated through MCP and one initiated manually should belong to the same underlying workspace, asset history, generation record, authorisation and commercial ledger. The manual UI is not merely a fallback for agents; it is a first-class product surface in its own right.

## Relationship to Tessera and Travis

| Product | Role |
| --- | --- |
| **Tramela** | The video-production product: the creator experience, generation capability and commercial relationship. |
| **Tessera** | General-purpose delegated computer-use infrastructure; computers, workers, skills and durable execution. |
| **Travis** | A personal intelligence and work coordinator that may operate Tramela directly or delegate work through Tessera. |

Tramela is not a Tessera feature or a renaming of Tessera. It has a separate customer, product context, economics and identity. The products can complement each other without requiring Tramela's fundamental generation path to depend on browser automation.

## Commercial thesis

The principal hypothesis is a material reduction in the **cost per generation** relative to the customer's existing route, holding comparable output specifications and acceptance rates constant for the initial comparison.

Suppose a creator spends US$200 for 100 generations. The illustrative reference price is US$2 per generation. A US$1 customer price would represent a 50% reduction. If Tramela's complete variable cost were US$0.65, its contribution before fixed overhead would be US$0.35 per generation. These are scenario values, not findings about a particular customer, verified supplier economics or established pricing.

The potential advantage could come from direct procurement, selection of appropriate lower-cost model endpoints, competing suppliers, or optimised hosted inference. Where economics allow, Tramela could share savings with its customers while retaining a sustainable margin.

The customer should buy a valuable production capability, not the privilege of accessing an interchangeable API. The product must deliver a coherent generation experience and make the economics legible.

Subscription, generation credits, pay-as-you-go and combinations of those approaches are possible commercial structures. No pricing model has been selected.

## Preliminary supplier research

Publicly documented API pricing establishes plausible routes worth testing. The figures below are USD list-price calculations for a 15-second output, not reconciled invoices or claims of equivalent output.

| Intended capability | Candidate | Listed inference price | 15 seconds |
| --- | --- | ---: | ---: |
| Character replacement | [Pruna p-video-replace](https://docs.api.pruna.ai/guides/models/p-video-replace) | $0.03/s at 720p | $0.45 |
| Motion transfer | [Pruna p-video-animate](https://docs.api.pruna.ai/guides/models/p-video-animate) | $0.03/s at 720p | $0.45 |
| Prompt-based generation with generated audio | [Pruna p-video-2-pro](https://docs.api.pruna.ai/guides/models/p-video-2-pro) | $0.025–$0.075/s at 768p, depending on mode | $0.375–$1.125 |
| Reference-conditioned generation | [Pruna p-video-2-pro-reference](https://docs.api.pruna.ai/guides/models/p-video-2-pro-reference) | Output plus reference inputs, depending on configuration | Variable |

The fact that one supplier documents endpoints relevant to all three capabilities is particularly promising. It does not establish that the outputs satisfy client zero, that all required controls are supported, or that the supplier's terms permit Tramela's intended commercial use.

For comparison, Higgsfield's public [Genjutsu Light Object Swap](https://open.higgsfield.ai/models/higgsfield/genjutsu-light/object-swap/v1.0/playground) and [standard Object Swap](https://open.higgsfield.ai/models/higgsfield/genjutsu/object-swap/v1.0/playground) API pricing were identified in the initial research as US$2.21 and US$5.17 respectively for a 15-second, 720p request. Compared with Pruna's US$0.45 character replacement, these are meaningful published price gaps. They do **not** establish savings against a creator's actual Higgsfield subscription or prove model equivalence.

Other avenues identified include [BytePlus ModelArk](https://docs.byteplus.com/en/docs/modelark/model-pricing), [Kling Motion Control on fal](https://fal.ai/kling-motion-control), and [Wan2.2 Animate](https://github.com/Wan-Video/Wan2.2), an existing model with downloadable weights and inference tooling. Self-hosting is an avenue for later economic comparison, not a prerequisite or current commitment.

## What is established, and what is not

**Established:** a real initial workload, three primary product capabilities, candidate provider APIs, a plausible inference cost gap, and the intended human/agent access model.

**Not yet established:** live generation quality for all three capabilities, actual comparable customer spending, operating costs including retries and infrastructure, commercial redistribution and model/data usage rights, repeatable demand, unit economics or production readiness.

The first evidence that would materially move this initiative forward is a set of representative, rights-cleared generations across the three capabilities, evaluated against client zero's actual production requirements and actual costs. Provider terms, model limitations, privacy and authorisation must also support the intended offering. Neither cheaper generation nor a successful single output alone is equivalent to a validated business.

The product vision is to build a specialized, economically compelling generation platform that becomes useful infrastructure for people and agents producing video.

---

**Status:** Founding context only. Implementation and formal product requirements are maintained separately as the initiative develops.
