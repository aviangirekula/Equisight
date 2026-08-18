# DESIGN

The rationale for NSAM, and the argument each technical decision is making. This
document exists because the engineering is only defensible if the reasoning
behind it is, and because a system that modulates how a disabled person
perceives the world should be able to explain itself.

---

## 1. The mechanism this addresses

Public space is built to a sensory specification. Not an explicit one, but a
real one, and it is legible in the materials: fluorescent and now high-CRI LED
lighting chosen for lumens per watt, hard reflective surfaces chosen for
cleaning cost, tiled and vaulted transit halls whose reverberation times run
well past two seconds, and advertising density set by what the space can be
sold for rather than what a person can filter.

Every one of those choices has an implied user: someone whose sensory gating
handles broadband noise, flicker, and visual clutter without conscious effort.
That user is a real majority. They are also a specification, and people outside
it are not accommodated by exception, they are excluded by design.

The exclusion is sequential, and naming the sequence matters more than naming
the discomfort:

1. **Spatial exclusion.** A concourse, a supermarket, or an open-plan office
   reliably triggers sensory overload, so the person avoids it. Not "finds it
   unpleasant". Avoids it.
2. **Transit exclusion.** Avoiding stations and buses removes the connective
   tissue between everywhere else. The catchment area of a life shrinks to what
   can be reached without passing through a hostile space.
3. **Employment and education exclusion.** Jobs and courses inside that shrunken
   catchment, in buildings that are themselves tolerable, are a small subset.
   Underemployment follows, and it is routinely misread as a deficit of
   capability rather than a property of the built environment.

Autistic adult employment rates sit far below both the general population and
the broader disabled population across the OECD. That gap is multi-causal and it
would be dishonest to pin it on lighting and reverberation alone. But sensory
inaccessibility is one of its load-bearing causes, and it is the one that gets
treated as a personal sensitivity rather than an infrastructure defect.

## 2. The claim NSAM actually makes

Retrofitting sensory-hostile municipal infrastructure is a capital project
measured in decades and trillions. It should happen. It is not going to happen
on a timescale that helps anyone currently unable to take a train to an
interview.

NSAM's claim is narrow and, I think, defensible: **the filtering can be moved to
the edge**. A wearable can attenuate a specific person's specific environment in
real time, at a unit cost that is a rounding error against rebuilding a station.
That is a claim about *where the adaptation happens*, not a claim that
adaptation is no longer owed.

**This is a mitigation, not a substitute.** A person wearing NSAM in a badly
designed station is still in a badly designed station. If NSAM works perfectly it
makes an inaccessible space survivable, which is a smaller and more conditional
good than making the space accessible. Anyone citing this project as evidence
that sensory-hostile design is now a solved problem has inverted the argument.
The right reading is the opposite: a device this crude helping this much is an
indictment of the baseline.

## 3. Why each technical choice is what it is

### 3.1 Per-wearer calibration is the core, not a setting

`Calibration.ts` captures the wearer's resting level per channel and treats it
as zero. Everything downstream is expressed relative to that.

This is the single most important decision in the project. The alternative,
fixed thresholds, encodes one nervous system as correct. Concretely: a person
with ADHD may have a resting head-motion level that a neurotypically-tuned
system reads as agitation, so it sits permanently in ELEVATED, attenuating
constantly, until they switch it off. A person whose overload response is freeze
rather than flight may sit below every fixed threshold while genuinely flooding,
and get no support at exactly the moment they need it most.

A device built to argue that the standard-user assumption is harmful cannot
itself assume a standard user. Fixed thresholds here would not be a tuning
shortcut, they would be a category error.

The baseline is capped at 0.6 (`MAX_SAFE_BASELINE`) because a baseline near 1
would mean nothing can ever register, silently disabling the system while
appearing to work. Failure should be visible.

### 3.2 Attenuation is radial, and the fovea is never touched

`FOVEAL_RADIUS` in the shader is a hard constant, not an input. The centre of
view stays clear at all times.

The safety argument is immediate: someone in the ESCAPE state is a person trying
to leave a space, probably moving, possibly on a platform. Obscuring the centre
of their vision to reduce their sensory load would trade a distressing situation
for a dangerous one.

The perceptual argument is that this is also simply where the load is. Peripheral
vision is disproportionately responsible for motion detection and for the
sense-of-crowding that drives the response. Attenuating the periphery removes
most of the load while costing almost nothing in task vision.

### 3.3 There is a ceiling, and it is deliberately low

`MAX_ATTEN = 0.80`, hard-coded and commented in the shader.

An assistive device must never be able to fully occlude its wearer's vision. The
state in which the system pushes hardest is precisely the state in which the
wearer is least able to troubleshoot a device that has blinded them. The ceiling
is not a quality compromise, it is the property that makes maximum attenuation
safe to reach automatically.

### 3.4 Every transition eases, because a hard cut is itself an assault

Fusion smoothing plus a second per-frame easing stage puts a full CALM to ESCAPE
transition in the 1.5 to 3 second band.

A system that snapped the world dark on crossing a threshold would be a sudden
unexpected large visual change, which is a textbook overload trigger. It would
detect distress and then add to it. Worse, near a threshold it would oscillate,
producing exactly the flicker that hostile lighting produces. The hysteresis in
`OverloadIndex` exists for the same reason, and it is asymmetric on purpose:
rising is responsive, falling is reluctant. Withdrawing support from someone who
is still on the edge is worse than holding it slightly too long.

### 3.5 The anchor line gets brighter when everything else dims

The one element that increases in salience during ESCAPE is the horizontal
reference bar.

Overload degrades the sense of level and of heading. The anchor holds
world-horizontal regardless of head roll or pitch, which gives the vestibular
system a fixed reference to agree with. Attenuating it along with everything else
would remove the wearer's orientation cue at the moment they most need to walk
out of a room. So the design inverts: as the world is turned down, the thing
that tells you which way is level is turned up.

### 3.6 ESCAPE ducks audio, it does not mute it

Muting would remove the ability to hear a vehicle, a shout, or someone speaking
directly to the wearer. That converts a sensory problem into a safety problem.
Ducking lowers the floor and leaves the world audible.

### 3.7 Stubs report zero and say so

Every channel carries a LIVE / PROXY / STUB tag, surfaced live in the HUD, and
fusion excludes STUB channels and renormalizes the remaining weights.

The failure mode this prevents is specific and serious. If a missing sensor
silently contributed zero to a weighted mean, an unwired microphone would make a
wearer in a screaming-loud station look calmer to the system than they are, and
the device would withhold support because of its own broken wiring. Renormalizing
over live channels means a partial sensor set produces a weaker estimate rather
than a confidently wrong one.

The same principle governs the volatility map, where sectors with insufficient
evidence are marked unvisited and are never recommended. "I have no data about
that direction" and "that direction is calm" are different claims, and a device
that conflates them will eventually send someone somewhere bad with total
confidence.

## 4. What this build does not do

Stated plainly, because a prototype that overstates itself is worse than no
prototype.

- **It does not attenuate the physical world.** Spectacles is optical
  see-through. The shader attenuates the render target. Photons arriving through
  the glass are unaffected. The concept's polarized liquid-crystal lens has no
  API and no shipping hardware. What is demonstrated here is the control system
  that would drive such a lens, not the lens. See PROXIES.md P3.
- **It does not track eyes.** There is no gaze API in this SDK. The clear region
  is centred on the head, not the gaze. For a wearer who holds their head still
  and scans with their eyes, the clear region will be in the wrong place. This is
  the largest functional gap between the build and the concept.
- **It does not route.** There is no navigation API. The volatility map expresses
  a heading preference over directions the wearer has already sampled. A compass,
  not a map.
- **It does not detect scene motion.** Optical flow is stubbed. Head motion
  covers most egomotion-driven flow, but a crowd surging while the wearer stands
  still is currently invisible to the system, and that is one of the canonical
  cases this class of device should catch.
- **It has never run on hardware.** Every measurement here is Lens Studio Preview
  on a laptop. The thermal envelope is designed for but unverified.
- **It has never been evaluated with a neurodivergent user.** Every threshold
  default in this build is my inference, not anyone's reported experience. The
  calibration system exists so those defaults matter less, but defaults still
  shape a first impression, and a first impression decides whether a device gets
  a second use.

## 5. The adoption cost this design does not escape

Assistive technology carries stigma, and glasses that visibly mediate perception
carry it twice: once as a disability marker and once as a camera pointed at
everyone nearby.

NSAM does not solve this and it would be dishonest to imply otherwise. Three
things are true at once. First, head-worn displays are becoming socially legible
as consumer objects, which lowers the marker cost relative to a device that is
obviously medical. Second, that same normalisation is what makes bystanders
assume they are being recorded, which is a real social cost imposed on the wearer
for using an access tool. Third, the people most helped by this device are often
the people least equipped to absorb the social friction of explaining it, which
is close to the worst possible distribution of that cost.

The honest design response is not a slogan. It is that the device should be
useful enough to be worth the friction, should never require the wearer to
announce what it is for, and should degrade gracefully to something that looks
like ordinary eyewear. That is a low bar and this prototype does not clear all
of it.

## 6. The argument this project is for

If a 400-line control system running on consumer hardware can measurably reduce
the sensory load of a hostile space, then the accessibility of that space was
never a fixed physical fact. It was a design decision with an owner.

That is the point worth making, and it cuts against the device as much as for it.
A wearable relocates the cost of a bad decision onto the person harmed by it:
they buy it, wear it, charge it, maintain it, and absorb the stigma, while the
station that caused the problem changes nothing. NSAM should be understood as
evidence in an argument about infrastructure, and as a stopgap for the decades
during which that argument is being lost.
