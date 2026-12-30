# Copyright (c) OpenMMLab. All rights reserved.
from .base_models import (BaseConditionalGAN, BaseEditModel, BaseGAN,
                          BaseMattor, BaseTranslationModel, BasicInterpolator,
                          ExponentialMovingAverage)
from .data_preprocessors import DataPreprocessor, MattorPreprocessor
from .editors import *  # noqa: F401, F403
from .editors import _HAS_MMCV_EXT

if _HAS_MMCV_EXT:
    from .losses import *  # noqa: F401, F403

__all__ = [
    'BaseGAN', 'BaseTranslationModel', 'BaseEditModel', 'MattorPreprocessor',
    'DataPreprocessor', 'BasicInterpolator', 'BaseMattor', 'BasicInterpolator',
    'ExponentialMovingAverage', 'BaseConditionalGAN'
]

if not _HAS_MMCV_EXT:
    # Expose base components and BasicVSR without bulk loss registration.
    __all__ += ['BasicVSR', 'BasicVSRNet']
