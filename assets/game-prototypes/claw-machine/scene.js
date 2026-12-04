// The floor uses normalized cabinet coordinates. Larger z values are closer to the glass.
const ClawScene = (() => {
  const width = 720;
  const ceiling = 216;
  const chute = { x: 0.12, z: 0.83 };
  const jawReach = 33;
  const depthScale = z => 0.83 + z * 0.30;
  const depthWidth = z => 566 + z * 128;

  function gripOffset(toy, z, tilt) {
    const height = toy.kind.size * toy.kind.grip;
    return {
      x: Math.sin(tilt) * height * depthScale(z) / depthWidth(z),
      lift: Math.cos(tilt) * height,
    };
  }

  function gripPoint(toy) {
    const offset = gripOffset(toy, toy.z, toy.tilt);
    return { x: toy.x + offset.x, z: toy.z, lift: offset.lift };
  }

  function create(canvas) {
    const ctx = canvas.getContext('2d');
    let height = canvas.height;

    function project(x, z, lift = 0) {
      const scale = depthScale(z);
      const backFloor = 190;
      const frontFloor = height - 24;
      return {
        x: width / 2 + (x - 0.5) * depthWidth(z),
        y: backFloor + z * (frontFloor - backFloor) - lift * scale,
        scale,
      };
    }

    function polygon(points, color) {
      ctx.beginPath();
      points.forEach(({ x, y }, index) => {
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }

    function line(from, to, color, thickness) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = thickness;
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    function ellipse(x, y, rx, ry, color) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    function metal(x, y, w, h, radius) {
      const gradient = ctx.createLinearGradient(x, y, x, y + h);
      gradient.addColorStop(0, '#f5fff7');
      gradient.addColorStop(0.39, '#afc7bf');
      gradient.addColorStop(0.48, '#708d88');
      gradient.addColorStop(1, '#405759');
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#4c6261';
      ctx.stroke();
    }

    function room() {
      const wall = ctx.createRadialGradient(360, 80, 10, 360, 105, 325);
      wall.addColorStop(0, '#fbf5d7');
      wall.addColorStop(0.75, '#c4e2d4');
      wall.addColorStop(1, '#8cbcb2');
      ctx.fillStyle = wall;
      ctx.fillRect(0, 0, width, height);

      const leftBack = project(0, 0);
      const rightBack = project(1, 0);
      const leftFront = project(0, 1);
      const rightFront = project(1, 1);
      polygon([{ x: 0, y: 0 }, { x: leftBack.x, y: 40 }, leftBack, leftFront, { x: 0, y: leftFront.y }], '#86b6b0');
      polygon([{ x: width, y: 0 }, { x: rightBack.x, y: 40 }, rightBack, rightFront, { x: width, y: rightFront.y }], '#9cc4be');

      const floor = ctx.createLinearGradient(0, leftBack.y, 0, leftFront.y);
      floor.addColorStop(0, '#a9c8b6');
      floor.addColorStop(1, '#f1ebce');
      polygon([leftBack, rightBack, rightFront, leftFront], floor);

      for (let i = 0; i <= 10; i++) {
        line(project(i / 10, 0), project(i / 10, 1), '#51827745', 1);
      }
      for (let i = 0; i <= 8; i++) {
        line(project(0, i / 8), project(1, i / 8), '#51827745', 1);
      }
      for (const x of [0.04, 0.96]) {
        const foot = project(x, 0);
        line({ x: foot.x, y: 50 }, foot, '#e8fff1b8', 5);
        line({ x: foot.x, y: 50 }, foot, '#efffe77c', 12);
      }

      const lip = [project(0.022, 0.695), project(0.214, 0.695), project(0.214, 0.985), project(0.022, 0.985)];
      const opening = [project(0.038, 0.73), project(0.198, 0.73), project(0.198, 0.96), project(0.038, 0.96)];
      polygon(lip, '#4c7371');
      polygon(opening, '#30464a');
      line(opening[0], opening[1], '#1b3139', 3);
      line(lip[2], lip[3], '#f0f5dc', 3);
      line(leftFront, rightFront, '#8dad9b', 3);

      const sill = leftFront.y + 4;
      ctx.fillStyle = '#506f66';
      ctx.fillRect(0, sill, width, height - sill);
      ctx.fillStyle = '#b5ceba';
      ctx.fillRect(0, sill, width, 4);
      for (const x of [0.015, 0.985]) {
        line(project(x, 0, ceiling), project(x, 1, ceiling), '#557875', 9);
        line(project(x, 0, ceiling + 3), project(x, 1, ceiling + 3), '#d7ebdb', 3);
      }
    }

    function shadow(x, z, size) {
      const floor = project(x, z);
      ellipse(floor.x, floor.y + 2, size * floor.scale, size * floor.scale * 0.24, '#243b3860');
    }

    function plush(toy, x, z, lift, tilt, opacity = 1) {
      const { image, size } = toy.kind;
      if (!image.naturalWidth) return;
      const point = project(x, z, lift);
      const h = size * point.scale;
      const w = h * image.naturalWidth / image.naturalHeight;
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(point.x, point.y);
      ctx.rotate(tilt);
      ctx.drawImage(image, -w / 2, -h, w, h);
      ctx.restore();
    }

    function reticle(claw, dark, light) {
      const floor = project(claw.x, claw.z);
      const jaws = project(claw.x + claw.sway, claw.z, claw.lift - jawReach);
      line(jaws, floor, light + 'ae', 1.5);
      ellipse(floor.x, floor.y, 29 * floor.scale, 10 * floor.scale, light + '3f');
      ctx.strokeStyle = dark;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = light;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ellipse(floor.x, floor.y, 3, 2, dark);
    }

    function markGrip(grip, dark, light) {
      const point = project(grip.x, grip.z, grip.lift);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 6 * point.scale, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = dark;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = light;
      ctx.stroke();
    }

    function clawAssembly(claw, payload) {
      const rail = project(0, claw.z, ceiling);
      metal(rail.x, rail.y - 6, depthWidth(claw.z), 12, 3);
      if (payload) plush(payload.toy, payload.x, payload.z, payload.lift, payload.tilt, payload.opacity);
      const root = project(claw.x, claw.z, ceiling);
      const head = project(claw.x + claw.sway, claw.z, claw.lift);
      const scale = head.scale;

      ctx.beginPath();
      ctx.moveTo(root.x, root.y + 5);
      ctx.quadraticCurveTo(root.x, (root.y + head.y) / 2, head.x, head.y);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#293b40';
      ctx.stroke();
      metal(root.x - 17 * scale, root.y - 10 * scale, 34 * scale, 21 * scale, 5);
      ellipse(root.x + 7 * scale, root.y + 1, 3 * scale, 3 * scale, '#fff0a6');

      ctx.save();
      ctx.translate(head.x, head.y);
      ctx.scale(scale, scale);
      ctx.lineCap = 'round';
      const spread = 14 + 17 * claw.open;

      ctx.beginPath();
      ctx.moveTo(1, 6);
      ctx.quadraticCurveTo(10, 19, 3, 29);
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#6a8680';
      ctx.stroke();

      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 8, 8);
        ctx.bezierCurveTo(side * (spread - 5), 14, side * (spread + 5), 28, side * (spread - 8), 36);
        ctx.lineWidth = 9;
        ctx.strokeStyle = '#395653';
        ctx.stroke();
        ctx.lineWidth = 5.5;
        ctx.strokeStyle = '#dce7dc';
        ctx.stroke();
      }

      metal(-14, -9, 28, 21, 6);
      ellipse(0, 1, 4.2, 4.2, '#4f6f67');
      ellipse(-0.7, 0, 1.8, 1.8, '#cde7d6');
      ctx.restore();
    }

    return (toys, claw, aim, payload, aiming) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpi = Math.min(window.devicePixelRatio || 1, 2);
      const backingWidth = Math.max(1, Math.round(rect.width * dpi));
      const backingHeight = Math.max(1, Math.round(rect.height * dpi));
      if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
      }
      const scale = backingWidth / width;
      height = backingHeight / scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      room();
      for (const toy of toys) {
        if (toy !== payload?.toy) shadow(toy.x, toy.z, toy.kind.size * 0.32);
      }
      const dark = aim?.steady ? '#186645' : aim ? '#845114' : '#5d6862';
      const light = aim?.steady ? '#abffc3' : aim ? '#ffe283' : '#ffffff';
      if (aiming) reticle(claw, dark, light);

      let clawDrawn = false;
      for (const toy of toys) {
        if (toy === payload?.toy) continue;
        if (!clawDrawn && toy.z > claw.z) {
          clawAssembly(claw, payload);
          clawDrawn = true;
        }
        plush(toy, toy.x, toy.z, 0, toy.tilt);
        if (aim?.toy === toy) markGrip(aim.grip, dark, light);
      }
      if (!clawDrawn) clawAssembly(claw, payload);
    };
  }

  return { create, chute, gripOffset, gripPoint, jawReach };
})();
