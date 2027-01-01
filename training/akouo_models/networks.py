"""The two networks, designed for akouo and built from PyTorch's standard parts.

Both read a run of pictures and give, for every picture, how likely each label is. Label 0 means
"nothing new here". Short recordings in a group are filled up with zeros, and both networks are
built so that this filling never changes the answer.
"""
import math

import torch
import torch.nn.functional as F
from torch import nn


class Attention(nn.Module):
    """One Transformer layer: every moment looks at every other moment, then is worked on alone."""

    def __init__(self, width: int, heads: int, dropout: float):
        super().__init__()
        self.heads, self.dropout = heads, dropout
        self.before_look, self.before_think = nn.LayerNorm(width), nn.LayerNorm(width)
        self.ask = nn.Linear(width, width * 3)
        self.join = nn.Linear(width, width)
        self.think = nn.Sequential(nn.Linear(width, width * 4), nn.GELU(), nn.Dropout(dropout), nn.Linear(width * 4, width))
        self.drop = nn.Dropout(dropout)

    def forward(self, x, real):
        b, t, d = x.shape
        q, k, v = self.ask(self.before_look(x)).reshape(b, t, 3, self.heads, d // self.heads).permute(2, 0, 3, 1, 4).unbind(0)
        seen = F.scaled_dot_product_attention(q, k, v, attn_mask=real, dropout_p=self.dropout if self.training else 0.0)
        x = x + self.drop(self.join(seen.transpose(1, 2).reshape(b, t, d)))
        return x + self.drop(self.think(self.before_think(x)))


class OverTime(nn.Module):
    """A Transformer over time, ending in one score per label for every picture."""

    def __init__(self, width: int, layers: int, heads: int, labels: int, dropout: float):
        super().__init__()
        self.layers = nn.ModuleList(Attention(width, heads, dropout) for _ in range(layers))
        self.last = nn.LayerNorm(width)
        self.out = nn.Linear(width, labels)
        self.register_buffer("rates", torch.exp(torch.arange(0, width, 2) * (-math.log(10000.0) / width)), persistent=False)

    def forward(self, x, lengths=None):
        when = torch.arange(x.shape[1], device=x.device).to(x.dtype)[:, None] * self.rates
        x = x + torch.stack([when.sin(), when.cos()], -1).flatten(1)
        # which pictures are real and not filling, for each recording in the group
        real = None if lengths is None else (torch.arange(x.shape[1], device=x.device) < lengths[:, None])[:, None, None, :]
        for layer in self.layers:
            x = layer(x, real)
        return self.out(self.last(x)).log_softmax(-1)


def _norm(width: int) -> nn.GroupNorm:
    return nn.GroupNorm(8, width)  # works on one picture at a time, so filling can't leak in


class Residual(nn.Module):
    """Two small image filters plus a shortcut around them."""

    def __init__(self, before: int, after: int, stride: int):
        super().__init__()
        self.a, self.b = nn.Conv2d(before, after, 3, stride, 1, bias=False), nn.Conv2d(after, after, 3, 1, 1, bias=False)
        self.na, self.nb = _norm(after), _norm(after)
        self.short = nn.Identity() if before == after and stride == 1 else nn.Conv2d(before, after, 1, stride, bias=False)

    def forward(self, x):
        return F.relu(self.short(x) + self.nb(self.b(F.relu(self.na(self.a(x))))))


# channels per stage, filters per stage, Transformer width, layers, heads, dropout
LIP_SIZES = {
    "tiny": ((16, 32, 64, 96), 1, 144, 3, 4, 0.1),
    "base": ((64, 128, 256, 512), 2, 512, 12, 8, 0.1),
}
LIP_PICTURE = 88  # pixels across, cut from the data tool's 96


class LipNet(nn.Module):
    """Mouth close-ups to sounds. Input: recordings x pictures x 88 x 88, grey, 0 to 255."""

    def __init__(self, size: str, labels: int):
        super().__init__()
        channels, depth, width, layers, heads, dropout = LIP_SIZES[size]
        self.front = nn.Conv3d(1, channels[0], (5, 7, 7), (1, 2, 2), (2, 3, 3), bias=False)  # looks at 5 pictures at once
        self.front_norm = _norm(channels[0])
        stages, before = [], channels[0]
        for n, after in enumerate(channels):
            for i in range(depth):
                stages.append(Residual(before, after, 2 if n and i == 0 else 1))
                before = after
        self.picture = nn.Sequential(*stages)
        self.join = nn.Linear(before, width)
        self.time = OverTime(width, layers, heads, labels, dropout)

    def forward(self, pictures, lengths=None):
        b, t, h, w = pictures.shape
        x = pictures.to(self.join.weight.dtype)
        # each picture is evened out by itself, so a dark room and a bright one look alike
        x = x - x.mean((2, 3), keepdim=True)
        x = x / (x.square().mean((2, 3), keepdim=True) + 1.0).sqrt()
        x = self.front(x[:, None]).transpose(1, 2).flatten(0, 1)
        x = F.max_pool2d(F.relu(self.front_norm(x)), 3, 2, 1)
        x = self.picture(x).mean((2, 3)).reshape(b, t, -1)
        return self.time(self.join(x), lengths)


class SpellingNet(nn.Module):
    """Hand points to letters. Input: recordings x pictures x 63 numbers; all zeros where no hand was seen."""

    def __init__(self, labels: int, width: int = 192, layers: int = 4, heads: int = 4, dropout: float = 0.1):
        super().__init__()
        self.nearby = nn.Conv1d(64, width, 5, padding=2)  # looks at 5 pictures at once
        self.time = OverTime(width, layers, heads, labels, dropout)

    def forward(self, hands, lengths=None):
        seen = (hands.abs().sum(-1, keepdim=True) > 0).to(hands.dtype)
        x = self.nearby(torch.cat([hands, seen], -1).transpose(1, 2)).transpose(1, 2)
        return self.time(F.gelu(x), lengths)
