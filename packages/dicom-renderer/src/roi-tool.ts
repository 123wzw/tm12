export interface RoiAnnotation {
  id: string;
  type: 'rectangle' | 'circle' | 'polygon' | 'freehand';
  points: Array<{ x: number; y: number }>;
  color: string;
  label: string;
  description?: string;
  severity?: 'normal' | 'low' | 'medium' | 'high' | 'critical';
  findingType?: string;
  etag?: string;
}

export class RoiAnnotationTool {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private annotations: RoiAnnotation[] = [];
  private drawing: boolean = false;
  private currentType: RoiAnnotation['type'] = 'rectangle';
  private currentPoints: Array<{ x: number; y: number }> = [];
  private currentColor: string = '#ff0000';
  private onAnnotationCreated?: (annotation: RoiAnnotation) => void;
  private onAnnotationSelected?: (annotation: RoiAnnotation | null) => void;
  private selectedId: string | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas context');
    this.ctx = ctx;
    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.canvas.addEventListener('mousedown', this.handleMouseDown);
    this.canvas.addEventListener('mousemove', this.handleMouseMove);
    this.canvas.addEventListener('mouseup', this.handleMouseUp);
    this.canvas.addEventListener('mouseleave', this.handleMouseUp);
  }

  private handleMouseDown = (e: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const clicked = this.findAnnotationAt(x, y);
    if (clicked) {
      this.selectedId = clicked.id;
      this.onAnnotationSelected?.(clicked);
      return;
    }

    this.selectedId = null;
    this.onAnnotationSelected?.(null);

    this.drawing = true;
    this.currentPoints = [{ x, y }];

    if (this.currentType === 'freehand') {
      this.currentPoints.push({ x, y });
    }
  };

  private handleMouseMove = (e: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (!this.drawing) return;

    if (this.currentType === 'freehand') {
      this.currentPoints.push({ x, y });
    } else if (this.currentType === 'rectangle' || this.currentType === 'circle') {
      this.currentPoints[1] = { x, y };
    }

    this.render();
  };

  private handleMouseUp = (): void => {
    if (!this.drawing) return;
    this.drawing = false;

    if (this.currentPoints.length < 2) {
      this.currentPoints = [];
      this.render();
      return;
    }

    const annotation: RoiAnnotation = {
      id: `roi_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      type: this.currentType,
      points: [...this.currentPoints],
      color: this.currentColor,
      label: 'Unnamed',
    };

    this.annotations.push(annotation);
    this.currentPoints = [];
    this.render();
    this.onAnnotationCreated?.(annotation);
  };

  private findAnnotationAt(x: number, y: number): RoiAnnotation | null {
    for (const ann of this.annotations) {
      if (ann.type === 'rectangle' && ann.points.length >= 2) {
        const minX = Math.min(ann.points[0].x, ann.points[1].x);
        const maxX = Math.max(ann.points[0].x, ann.points[1].x);
        const minY = Math.min(ann.points[0].y, ann.points[1].y);
        const maxY = Math.max(ann.points[0].y, ann.points[1].y);

        if (x >= minX - 5 && x <= maxX + 5 && y >= minY - 5 && y <= maxY + 5) {
          return ann;
        }
      }
    }
    return null;
  }

  setAnnotationType(type: RoiAnnotation['type']): void {
    this.currentType = type;
  }

  setColor(color: string): void {
    this.currentColor = color;
  }

  addAnnotation(annotation: RoiAnnotation): void {
    this.annotations.push(annotation);
    this.render();
  }

  removeAnnotation(id: string): void {
    this.annotations = this.annotations.filter(a => a.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.render();
  }

  updateAnnotation(id: string, updates: Partial<RoiAnnotation>): void {
    const idx = this.annotations.findIndex(a => a.id === id);
    if (idx >= 0) {
      this.annotations[idx] = { ...this.annotations[idx], ...updates };
      this.render();
    }
  }

  getAnnotations(): RoiAnnotation[] {
    return [...this.annotations];
  }

  setAnnotations(annotations: RoiAnnotation[]): void {
    this.annotations = [...annotations];
    this.render();
  }

  setOnAnnotationCreated(callback: (annotation: RoiAnnotation) => void): void {
    this.onAnnotationCreated = callback;
  }

  setOnAnnotationSelected(callback: (annotation: RoiAnnotation | null) => void): void {
    this.onAnnotationSelected = callback;
  }

  render(): void {
    for (const ann of this.annotations) {
      this.drawAnnotation(ann, ann.id === this.selectedId);
    }

    if (this.drawing && this.currentPoints.length > 0) {
      this.drawShape(this.currentType, this.currentPoints, this.currentColor, false);
    }
  }

  private drawAnnotation(ann: RoiAnnotation, selected: boolean): void {
    this.drawShape(ann.type, ann.points, ann.color, selected);

    if (ann.label && ann.points.length > 0) {
      this.ctx.fillStyle = ann.color;
      this.ctx.font = '12px sans-serif';
      this.ctx.fillText(ann.label, ann.points[0].x, ann.points[0].y - 5);
    }
  }

  private drawShape(type: RoiAnnotation['type'], points: Array<{ x: number; y: number }>,
    color: string, selected: boolean): void {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = selected ? 3 : 2;
    this.ctx.setLineDash(selected ? [5, 5] : []);

    if (type === 'rectangle' && points.length >= 2) {
      const x = Math.min(points[0].x, points[1].x);
      const y = Math.min(points[0].y, points[1].y);
      const w = Math.abs(points[1].x - points[0].x);
      const h = Math.abs(points[1].y - points[0].y);
      this.ctx.strokeRect(x, y, w, h);
    } else if (type === 'circle' && points.length >= 2) {
      const dx = points[1].x - points[0].x;
      const dy = points[1].y - points[0].y;
      const radius = Math.sqrt(dx * dx + dy * dy);
      this.ctx.beginPath();
      this.ctx.arc(points[0].x, points[0].y, radius, 0, Math.PI * 2);
      this.ctx.stroke();
    } else if (type === 'polygon' && points.length >= 2) {
      this.ctx.beginPath();
      this.ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        this.ctx.lineTo(points[i].x, points[i].y);
      }
      this.ctx.closePath();
      this.ctx.stroke();
    } else if (type === 'freehand' && points.length >= 2) {
      this.ctx.beginPath();
      this.ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        this.ctx.lineTo(points[i].x, points[i].y);
      }
      this.ctx.stroke();
    }

    this.ctx.setLineDash([]);
  }

  destroy(): void {
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    this.canvas.removeEventListener('mousemove', this.handleMouseMove);
    this.canvas.removeEventListener('mouseup', this.handleMouseUp);
    this.canvas.removeEventListener('mouseleave', this.handleMouseUp);
  }
}
