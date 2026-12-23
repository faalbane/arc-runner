// The two scenes that are not flown: dropping the bomb into the reactor, and getting away. STUB
import * as THREE from '../vendor/three.module.min.js';

export class Cinema {
  constructor({ world, ship, fx, post, audio, ui, reduced }) {
    Object.assign(this, { world, ship, fx, post, audio, ui, reduced });
    this.object = new THREE.Group();        // sets, in render space; added to the scene once
    this.active = null;                     // null | 'intro' | 'outro'
    this.actor = null;                      // stands in for the sim while a scene runs: same shape, own `ship`
    this.t = 0;
  }
  play(name, sim) {
    this.active = name; this.t = 0;
    this.actor = Object.create(sim); this.actor.ship = { ...sim.ship };
  }
  // Moves the actor and the camera. Returns false once the scene is over.
  update(dt, camera) {
    this.t += dt;
    const z = -(this.actor.ship.s - this.world.base);
    camera.position.set(4, 3, z + 14); camera.up.set(0, 1, 0); camera.lookAt(0, 0, z);
    return this.t < 0.5;
  }
  skip() { this.t = 1e3; }
  end() { this.active = null; this.actor = null; }
  // While a run is on: the set behind the start is put away once it is out of sight.
  tidy(sim) {}
}
