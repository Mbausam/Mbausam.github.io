/* Afterimage — the single source of truth for the gallery.
   The index page, every piece's on-screen label and the capture tools all read from here.
   Change `author` (and `links`) to put your own name on it. */
window.AFTERIMAGE = {
  name: 'Afterimage',
  author: 'Samuel Mbau',
  year: 2026,
  clips: false,   /* this copy, hosted on the portfolio site, keeps the posters and leaves the preview clips out */
  tagline: 'Simple rules, drawn in light.',
  intro:
    'Eight living systems. None of them is drawn or keyframed: each is a few lines of mathematics, ' +
    'solved in real time on your graphics card and left to do what it does. Touch them.',
  pieces: [
    {
      slug: '01-ink',
      num: '01',
      title: 'Ink',
      kicker: 'Fluid dynamics',
      rule: '∂u/∂t + (u·∇)u = −∇p + ν∇²u',
      blurb:
        'A Navier–Stokes solver running on the GPU. Every curl you see is the pressure field ' +
        'forcing the flow to stay incompressible, sixty times a second.',
      tags: ['WebGL2', 'Navier–Stokes', 'GPGPU'],
      accent: '#ff5c8a',
      hints: [['move', 'stir'], ['click', 'burst'], ['M', 'ink on paper']],
    },
    {
      slug: '02-horizon',
      num: '02',
      title: 'Horizon',
      kicker: 'General relativity',
      rule: 'd²u/dφ² + u = 3Mu²',
      blurb:
        'Light bent by a black hole. Each pixel fires a photon backwards through curved spacetime. ' +
        'The arc above the shadow is the far side of the disk, lifted into view by gravity.',
      tags: ['Ray marching', 'Geodesics', 'GLSL'],
      accent: '#ffb46b',
      hints: [['drag', 'orbit'], ['scroll', 'distance']],
    },
    {
      slug: '03-mycelium',
      num: '03',
      title: 'Mycelium',
      kicker: 'Physarum transport networks',
      rule: 'sense → turn → step → deposit',
      blurb:
        'Hundreds of thousands of blind agents, each following the scent left by the ones before it. ' +
        'Nobody draws the network. It draws itself.',
      tags: ['Agents', 'GPGPU', 'Emergence'],
      accent: '#7df9c8',
      hints: [['move', 'lure'], ['hold', 'repel'], ['1–4', 'strain']],
    },
    {
      slug: '04-strange',
      num: '04',
      title: 'Strange',
      kicker: 'Strange attractors',
      rule: 'ẋ = σ(y − x)   ẏ = x(ρ − z) − y   ż = xy − βz',
      blurb:
        'Deterministic systems that never repeat. A cloud of particles follows three coupled ' +
        'equations and settles onto a shape with fractal dimension.',
      tags: ['Particles', 'ODE', 'Transform on GPU'],
      accent: '#9db4ff',
      hints: [['drag', 'orbit'], ['click', 'next attractor'], ['scroll', 'zoom']],
    },
    {
      slug: '05-turing',
      num: '05',
      title: 'Turing',
      kicker: 'Reaction–diffusion',
      rule: '∂v/∂t = Dᵥ∇²v + uv² − (F + k)v',
      blurb:
        'Two chemicals, one feeding on the other. Alan Turing proposed it in 1952 to explain how ' +
        'a leopard gets its spots. Here it is poured in liquid metal.',
      tags: ['Gray–Scott', 'PDE', 'Shading'],
      accent: '#e7c6ff',
      hints: [['drag', 'seed'], ['1–5', 'regime'], ['A', 'atlas']],
    },
    {
      slug: '06-chaos',
      num: '06',
      title: 'Chaos',
      kicker: 'Double pendulum',
      rule: 'every pixel is a pendulum:  (x, y) → (θ₁, θ₂)',
      blurb:
        'A quarter of a million double pendulums released at once, each pixel a slightly different ' +
        'starting angle. Order survives in islands. Everything else forgets where it began.',
      tags: ['Chaos theory', 'RK4 on GPU', 'Phase space'],
      accent: '#ffd36b',
      hints: [['move', 'inspect a pendulum'], ['click', 'zoom in'], ['O', 'zoom out']],
    },
    {
      slug: '07-murmuration',
      num: '07',
      title: 'Murmuration',
      kicker: 'Flocking',
      rule: 'each bird watches its seven nearest neighbours',
      blurb:
        'Thousands of starlings and no leader. Alignment, cohesion, and a little fear of the falcon. ' +
        'Your cursor is the falcon.',
      tags: ['Boids', 'Spatial hashing', 'Instancing'],
      accent: '#ff9d7a',
      hints: [['move', 'hunt'], ['click', 'dive']],
    },
    {
      slug: '08-pond',
      num: '08',
      title: 'Pond',
      kicker: 'Wave equation',
      rule: '∂²h/∂t² = c²∇²h',
      blurb:
        'Koi beneath a surface that obeys the wave equation. The ripples bend the light that ' +
        'reaches the fish, and the fish make the ripples.',
      tags: ['Refraction', 'Caustics', 'Procedural animation'],
      accent: '#ff8a4c',
      hints: [['move', 'ripple'], ['click', 'feed'], ['N', 'rain']],
    },
  ],
};
