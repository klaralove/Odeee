import { ArrowLeft, ArrowRight } from 'lucide-react';

export interface LessonData {
  id: number;
  moduleLabel: string;
  title: string;
}

export const SAMPLE_LESSONS: LessonData[] = [
  {
    id: 1,
    moduleLabel: 'Module 4 · Mechanistic Interpretability',
    title: 'Superposition and Sparse Autoencoders in Transformers',
  },
  {
    id: 2,
    moduleLabel: 'Module 4 · Mechanistic Interpretability',
    title: 'Circuit Tracing and Induction Heads',
  },
  {
    id: 3,
    moduleLabel: 'Module 5 · Scalable Oversight',
    title: 'Debate, Iterated Amplification, and Process Supervision',
  },
];

interface SampleCoursePageProps {
  lessonId: number;
  onSelectLesson: (id: number) => void;
}

export function SampleCoursePage({ lessonId, onSelectLesson }: SampleCoursePageProps) {
  const current = SAMPLE_LESSONS.find((l) => l.id === lessonId) || SAMPLE_LESSONS[0];

  return (
    <div className="cr-card overflow-hidden">
      {/* Simulated BlueDot course navigation & header (explicitly ignored by extractor) */}
      <nav
        aria-label="Course lessons navigation"
        className="px-6 py-4 bg-[#FFFFFF] border-b-2 border-[#111111] flex items-center justify-between gap-4"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-heading text-base font-bold text-[#111111] whitespace-nowrap">
            AI Safety Fundamentals
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-label truncate">{current.moduleLabel}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {SAMPLE_LESSONS.map((lesson) => (
            <button
              key={lesson.id}
              type="button"
              onClick={() => onSelectLesson(lesson.id)}
              className={`px-4 py-2 rounded-full border-2 border-[#111111] font-label whitespace-nowrap cursor-pointer ${
                lesson.id === current.id
                  ? 'bg-[#FFE600] text-[#111111]'
                  : 'bg-[#FFFFFF] text-[#111111] hover:bg-[#FFF6A8]'
              }`}
            >
              Lesson {lesson.id}
            </button>
          ))}
        </div>
      </nav>

      {/* Simulated sidebar + main content split */}
      <div className="grid grid-cols-1 lg:grid-cols-[210px_1fr]">
        <aside className="hidden lg:block p-5 border-r-2 border-[#F2F2EE] bg-[#FFFFFF] space-y-4">
          <div className="font-label text-[#111111]">Unit Outline</div>
          <ul className="space-y-3">
            {SAMPLE_LESSONS.map((lesson) => (
              <li key={lesson.id}>
                <button
                  type="button"
                  onClick={() => onSelectLesson(lesson.id)}
                  className={`text-left w-full font-body text-sm leading-snug cursor-pointer px-3 py-2 rounded-[14px] ${
                    lesson.id === current.id
                      ? 'bg-[#FFF6A8] border-2 border-[#111111] font-bold'
                      : 'hover:bg-[#FFF6A8]/60'
                  }`}
                >
                  {lesson.id}. {lesson.title}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-[#111111] pt-3 border-t border-[#F2F2EE]">
            Sidebar navigation is ignored by the Chidera-Odesigo extractor.
          </p>
        </aside>

        <article className="bluedot-lesson-content px-6 py-7 md:px-10 md:py-8 max-w-3xl bg-[#FFFFFF]">
          {lessonId === 1 && <LessonOneContent />}
          {lessonId === 2 && <LessonTwoContent />}
          {lessonId === 3 && <LessonThreeContent />}

          {/* Lesson Pagination Footer (ignored by extractor) */}
          <footer className="mt-10 pt-5 border-t border-[#F2F2EE] flex items-center justify-between gap-4">
            <button
              type="button"
              disabled={lessonId <= 1}
              onClick={() => onSelectLesson(Math.max(1, lessonId - 1))}
              className="cr-btn-secondary disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ArrowLeft className="w-4 h-4" />
              Previous lesson
            </button>

            <button
              type="button"
              disabled={lessonId >= SAMPLE_LESSONS.length}
              onClick={() => onSelectLesson(Math.min(SAMPLE_LESSONS.length, lessonId + 1))}
              className="cr-btn-primary disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next lesson
              <ArrowRight className="w-4 h-4" />
            </button>
          </footer>
        </article>
      </div>
    </div>
  );
}

function LessonOneContent() {
  return (
    <div className="space-y-5 font-body text-[#111111]">
      <h1 className="font-heading text-2xl md:text-3xl font-bold text-[#111111] tracking-tight">
        Superposition and Sparse Autoencoders in Transformers
      </h1>

      <p>
        Modern large language models (LLMs) store far more concepts than they have individual
        neurons. Instead of dedicating one neuron to “Golden Gate Bridge” and another to
        “Python syntax errors”, networks pack thousands of concepts into overlapping linear
        directions inside the residual stream [1]. This phenomenon is known as{' '}
        <strong>polysemanticity</strong>, and it makes inspecting raw activations remarkably
        difficult.
      </p>

      <h2 className="font-heading text-xl font-bold text-[#111111] pt-2">
        Why Superposition Happens
      </h2>

      <p>
        In high-dimensional geometry, a vector space of dimension d can hold exponentially many
        nearly orthogonal vectors (i.e. vectors whose dot product ≈ 0). When features occur
        sparsely in natural text—e.g. a specific programming library appearing in less than 1%
        of tokens—the model can represent many independent concepts simultaneously with minimal
        interference.
      </p>

      <ul className="list-disc pl-6 space-y-2">
        <li>
          <strong>Sparsity drives compression:</strong> Because only a handful of concepts are
          active on any single token, interference stays bounded during forward passes.
        </li>
        <li>
          <strong>Linear representation hypothesis:</strong> High-level concepts correspond to
          one-dimensional directions in activation space, such as honesty → deception or
          base64 encoding → plain English.
        </li>
        <li>
          <strong>Monosemantic features:</strong> When we successfully disentangle these
          directions, individual latent units respond cleanly to a single interpretable idea.
        </li>
      </ul>

      <figure className="my-6 border-2 border-[#111111] rounded-[24px] overflow-hidden bg-[#FFFFFF]">
        <img
          src="/src/assets/images/diagram_residual_stream_1795620463427.jpg"
          alt="Diagram showing a Transformer block residual stream vector x prime feeding into a Sparse Autoencoder encoder and decoder to recover sparse interpretable latent features."
          referrerPolicy="no-referrer"
          className="w-full h-auto object-cover"
        />
        <figcaption className="px-4 py-3 text-sm text-[#111111] border-t-2 border-[#111111] bg-[#FFF6A8]">
          Figure 1: Decomposing a dense transformer residual stream into sparse, interpretable
          latent directions using a sparse autoencoder (SAE).
        </figcaption>
      </figure>

      <h2 className="font-heading text-xl font-bold text-[#111111] pt-2">
        Dictionary Learning with Sparse Autoencoders
      </h2>

      <p>
        To reverse superposition, researchers train a wide single-layer sparse autoencoder (SAE)
        on residual stream activations collected from millions of tokens (see Anthropic’s
        scaling work at https://transformer-circuits.pub). The autoencoder maps a d-dimensional
        activation vector into a much wider hidden layer of dimension m, where m ≥ 16 × d,
        using an L1 sparsity penalty so that fewer than 5% of hidden units fire at once.
      </p>

      <pre className="language-python p-4 rounded-[24px] bg-[#111111] text-[#FFFFFF] font-mono text-xs overflow-x-auto leading-relaxed">
        <code className="language-python">{`import torch
import torch.nn as nn

class SparseAutoencoder(nn.Module):
    def __init__(self, d_model: int, dict_size: int):
        super().__init__()
        self.encoder = nn.Linear(d_model, dict_size)
        self.decoder = nn.Linear(dict_size, d_model, bias=False)

    def forward(self, x: torch.Tensor):
        latents = torch.relu(self.encoder(x))
        recon = self.decoder(latents)
        l1_loss = latents.abs().sum(dim=-1).mean()
        return recon, l1_loss`}</code>
      </pre>

      <p>
        Once trained, each column of the decoder matrix corresponds to a candidate feature
        direction. Researchers evaluate whether a feature is genuinely monosemantic by
        checking top-activating dataset examples and performing causal steering interventions,
        where clamping a feature to a high value shifts model behavior predictably.
      </p>

      <table className="w-full text-sm border-collapse border-2 border-[#111111] rounded-[16px] overflow-hidden my-4">
        <thead className="bg-[#FFF6A8] text-[#111111]">
          <tr>
            <th className="text-left p-3 border-b-2 border-[#111111] font-heading font-bold">
              Method
            </th>
            <th className="text-left p-3 border-b-2 border-[#111111] font-heading font-bold">
              Feature Clarity
            </th>
            <th className="text-left p-3 border-b-2 border-[#111111] font-heading font-bold">
              Compute Overhead
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F2F2EE] bg-[#FFFFFF]">
          <tr>
            <td className="p-3 font-bold">Raw MLP Neurons</td>
            <td className="p-3">Low (highly polysemantic)</td>
            <td className="p-3">None</td>
          </tr>
          <tr>
            <td className="p-3 font-bold">PCA / SVD Directions</td>
            <td className="p-3">Moderate (orthogonal constraint)</td>
            <td className="p-3">Low</td>
          </tr>
          <tr>
            <td className="p-3 font-bold">Sparse Autoencoder (SAE)</td>
            <td className="p-3">High (overcomplete sparse basis)</td>
            <td className="p-3">Moderate</td>
          </tr>
        </tbody>
      </table>

      <p>
        Crucially, interpretability alone does not guarantee alignment, because understanding a
        deceptive circuit is only half the battle—we still need reliable ways to verify that
        safety fine-tuning removes dangerous capabilities rather than hiding them.
      </p>
    </div>
  );
}

function LessonTwoContent() {
  return (
    <div className="space-y-5 font-body text-[#111111]">
      <h1 className="font-heading text-2xl md:text-3xl font-bold text-[#111111] tracking-tight">
        Circuit Tracing and Induction Heads
      </h1>

      <p>
        While sparse autoencoders help us identify individual features inside a layer, circuits
        research studies how features connect across layers to implement algorithms. One of the
        cleanest discovered circuits in transformers is the <strong>induction head</strong>, a
        two-layer attention mechanism responsible for in-context pattern completion.
      </p>

      <h2 className="font-heading text-xl font-bold text-[#111111] pt-2">
        How Two Layers Cooperate
      </h2>

      <p>
        Suppose a prompt contains the sequence “A B ... A”. In layer one, a previous-token head
        copies information about token A into the residual stream at position B. In layer two,
        the induction head searches backward for keys matching the current token A, attends to
        the position right after the earlier A (which holds token B), and boosts the probability
        of predicting B next.
      </p>

      <ul className="list-disc pl-6 space-y-2">
        <li>
          <strong>K-Composition:</strong> The second layer’s key vector reads the output written
          by the first layer’s attention head into the residual stream.
        </li>
        <li>
          <strong>Phase transition:</strong> During pretraining, induction heads emerge abruptly
          and coincide with a sharp drop in in-context learning loss.
        </li>
      </ul>

      <p>
        Understanding these compositional pathways allows alignment researchers to test whether
        larger models reuse the same modular algorithms across languages, code, and reasoning
        tasks.
      </p>
    </div>
  );
}

function LessonThreeContent() {
  return (
    <div className="space-y-5 font-body text-[#111111]">
      <h1 className="font-heading text-2xl md:text-3xl font-bold text-[#111111] tracking-tight">
        Debate, Iterated Amplification, and Process Supervision
      </h1>

      <p>
        As AI systems tackle tasks too complex for human evaluators to grade from scratch—such
        as auditing 100,000 lines of unfamiliar kernel code—standard reinforcement learning from
        human feedback (RLHF) begins to break down. Scalable oversight protocols aim to amplify
        human judgment using AI assistance.
      </p>

      <h2 className="font-heading text-xl font-bold text-[#111111] pt-2">
        Core Oversight Protocols
      </h2>

      <p>
        In <strong>AI Safety via Debate</strong>, two copies of a model argue opposing sides of a
        question in front of a human judge. Because each debater can expose flaws or cherry-picked
        citations in the other’s argument, the truth should be easier to defend than a subtle
        falsehood.
      </p>

      <p>
        By contrast, <strong>process supervision</strong> rewards each intermediate reasoning step
        rather than only the final answer. Empirical studies on competition mathematics show
        that grading intermediate steps cuts logical hallucinations significantly and makes
        model reasoning far easier to audit.
      </p>
    </div>
  );
}
