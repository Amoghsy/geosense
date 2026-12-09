from typing import Dict, Any, List, Optional, Sequence
import numpy as np


def compute_segmentation_metrics(
    pred_mask: np.ndarray,
    gt_mask: np.ndarray,
    valid_mask: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    """
    Compute pixel-level binary segmentation metrics (IoU, Precision, Recall, F1, Confusion Matrix)
    with explicit NoData / invalid-pixel exclusion and zero-division safety.
    """
    if pred_mask.shape != gt_mask.shape:
        raise ValueError(f"Shape mismatch: pred={pred_mask.shape} vs gt={gt_mask.shape}")

    if valid_mask is None:
        valid = ~(np.isnan(pred_mask) | np.isnan(gt_mask))
    else:
        if valid_mask.shape != gt_mask.shape:
            raise ValueError(f"valid_mask shape mismatch: {valid_mask.shape} vs {gt_mask.shape}")
        valid = valid_mask.astype(bool) & ~(np.isnan(pred_mask) | np.isnan(gt_mask))

    valid_pixels = int(np.sum(valid))
    if valid_pixels == 0:
        raise ValueError("No valid pixels available after NoData masking.")

    p = (pred_mask[valid] > 0).astype(np.uint8)
    g = (gt_mask[valid] > 0).astype(np.uint8)

    tp = int(np.sum((p == 1) & (g == 1)))
    fp = int(np.sum((p == 1) & (g == 0)))
    fn = int(np.sum((p == 0) & (g == 1)))
    tn = int(np.sum((p == 0) & (g == 0)))

    denom_iou = tp + fp + fn
    iou = round(tp / denom_iou, 4) if denom_iou > 0 else 1.0
    precision = round(tp / (tp + fp), 4) if (tp + fp) > 0 else 0.0
    recall = round(tp / (tp + fn), 4) if (tp + fn) > 0 else 0.0
    f1 = round((2 * precision * recall) / (precision + recall), 4) if (precision + recall) > 0 else 0.0
    pos_rate = round(float(np.mean(g)), 4)

    return {
        "valid_pixels": valid_pixels,
        "excluded_nodata_pixels": int(gt_mask.size - valid_pixels),
        "positive_ground_truth_ratio": pos_rate,
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "iou": iou,
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
    }


def compute_classification_metrics(
    y_true: Sequence[str],
    y_pred: Sequence[str],
    labels: Sequence[str] = ("LOW", "MODERATE", "HIGH", "CRITICAL"),
) -> Dict[str, Any]:
    """Compute multiclass confusion matrix and per-class precision/recall/F1."""
    if len(y_true) != len(y_pred) or len(y_true) == 0:
        raise ValueError("y_true and y_pred must be non-empty sequences of equal length.")

    idx_map = {lbl: i for i, lbl in enumerate(labels)}
    n = len(labels)
    matrix = [[0 for _ in range(n)] for _ in range(n)]
    for t, p in zip(y_true, y_pred):
        if t in idx_map and p in idx_map:
            matrix[idx_map[t]][idx_map[p]] += 1

    per_class: Dict[str, Dict[str, Any]] = {}
    f1s: List[float] = []
    for i, lbl in enumerate(labels):
        tp = matrix[i][i]
        fp = sum(matrix[r][i] for r in range(n) if r != i)
        fn = sum(matrix[i][c] for c in range(n) if c != i)
        support = tp + fn
        prec = round(tp / (tp + fp), 4) if (tp + fp) > 0 else 0.0
        rec = round(tp / (tp + fn), 4) if (tp + fn) > 0 else 0.0
        f1 = round((2 * prec * rec) / (prec + rec), 4) if (prec + rec) > 0 else 0.0
        if support > 0:
            f1s.append(f1)
        per_class[lbl] = {
            "support": support,
            "precision": prec,
            "recall": rec,
            "f1_score": f1,
        }

    accuracy = round(sum(matrix[i][i] for i in range(n)) / len(y_true), 4)
    macro_f1 = round(sum(f1s) / len(f1s), 4) if f1s else 0.0

    return {
        "total_samples": len(y_true),
        "labels": list(labels),
        "confusion_matrix": matrix,
        "per_class": per_class,
        "accuracy": accuracy,
        "macro_f1": macro_f1,
    }
